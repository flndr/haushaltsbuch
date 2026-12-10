// API-Vertrag zwischen Server (server/) und Web-App (web/).
// Alle Geldbeträge sind ganze Cent. Datumswerte sind ISO-Strings (YYYY-MM-DD).
import type { LineMark } from './line-positions.ts'

/**
 * Bereich einer Kategorie: Lebensmittel, „Weitere Ausgaben“ oder „Nicht im Haushaltsbuch“
 * (excluded: nur die Kategorie „Ausgeschlossen“, PLAN.md Abschnitt 14).
 */
export type CategoryArea = 'food' | 'other' | 'excluded'

export interface Category {
  id: number
  /** Stabiler Schlüssel, z. B. "obst-gemuese". Bleibt gleich, auch wenn sich Name oder Farbe ändern. */
  key: string
  name: string
  /** Hex-Farbe für Diagramme und Markierungen. */
  color: string
  area: CategoryArea
}

/** Wie gut eine Bon-Zeile gelesen wurde (abgeleitet aus TextStatus und PriceStatus). */
export type ReadStatus = 'ok' | 'uncertain' | 'unreadable'

// ---- Felder des Lese-Schemas v3 ----------------------------------------------

/** item = Artikel; discount = Rabatt/Coupon; deposit = Pfand; deposit_return = Leergut/Pfandrückgabe */
export type LineKind = 'item' | 'discount' | 'deposit' | 'deposit_return'

/**
 * Bezug einer Rabatt- oder Pfandzeile: item = gehört zum Artikel `parentId`; receipt = gilt für
 * den ganzen Einkauf (wird anteilig verteilt); open = unklar, wird in der Prüfliste gefragt.
 */
export type LinkScope = 'item' | 'receipt' | 'open'

/**
 * Woraus sich der Bezug ergibt: user = vom Nutzer gewählt; name = Rabatttext nennt den Artikel;
 * math = Prozentsatz oder Betrag passt nur zu einem Nachbarn; position = es gibt nur einen Nachbarn;
 * model/layout/merchant = Hinweis des Modells bzw. Aufbau dieses Bons oder des Händlers;
 * same_category = beide Nachbarn haben dieselbe Kategorie.
 */
export type LinkSource = 'math' | 'position' | 'name' | 'model' | 'layout' | 'merchant' | 'same_category' | 'user'

/** Woher die Kategorie einer Position stammt: gemerkte Regel, Modell oder Nutzer. */
export type CategorySource = 'rule' | 'model' | 'user'

/**
 * Gesundheit einer Position (PLAN.md Abschnitt 15), in der Oberfläche „Bevorzugt“, „Nicht bevorzugt“
 * und „Ignoriert“. ignored = keine Nahrung, Babynahrung oder von Hand ignoriert; zählt nur in den
 * Prozenten der Seite „Gesundheit“ nicht mit, sonst überall wie jede andere Position. Unabhängig von
 * der Kategorie. null (in den Feldern) = noch nicht eingestuft.
 */
export type Health = 'preferred' | 'not_preferred' | 'ignored'

/**
 * Woher die Gesundheit stammt: gemerkte Regel, Modell (auch von einem früheren Kauf mit gleichem Bon-Text
 * übernommen) oder Nutzer. Regeln und Nutzer gelten als sicher; das Modell nur ab der Schwelle
 * (`HEALTH_MIN_CONFIDENCE`), darunter bleibt die Gesundheit offen (`health` null) mit Vorschlag.
 */
export type HealthSource = 'rule' | 'model' | 'user'

/**
 * Stand der Gesundheit einer Position: eine der drei Einstufungen, `uncertain` = offen, das Modell war
 * unsicher (Vorschlag vorhanden, bitte prüfen), `null` = noch nicht eingestuft (kein Vorschlag, z. B. von
 * vor der Einstufung). Offenes und nicht Eingestuftes zählt nicht in den Prozenten.
 */
export type HealthState = Health | 'uncertain' | null

/**
 * Herkunft des Produktnamens: printed = Bon-Text ist schon verständlich; expanded = Kürzel oder
 * Druckfehler eindeutig aufgelöst; guess = Vermutung (in der Oberfläche als „vermutet“ zeigen);
 * unknown = nicht auflösbar, Name = Bon-Text.
 */
export type NameSource = 'printed' | 'expanded' | 'guess' | 'unknown'

/** Lesestatus der Zeichen; inferred = fehlendes oder verdrucktes Zeichen eindeutig ergänzt („ergänzt“). */
export type TextStatus = 'ok' | 'inferred' | 'uncertain' | 'unreadable'

export type PriceStatus = ReadStatus

export type MerchantType =
  | 'supermarket'
  | 'drugstore'
  | 'bakery'
  | 'butcher'
  | 'gas_station'
  | 'beverage_store'
  | 'pharmacy'
  | 'other'

/** missing = kein Datum auf dem Bon; inferred = Zeichen ergänzt, Datum eindeutig; uncertain = Ziffern fehlen oder unsicher */
export type DateStatus = 'ok' | 'inferred' | 'uncertain' | 'missing'

/** Warum ein Foto ein zweites Mal gelesen wurde. */
export type RereadReason = 'sum_mismatch' | 'price_uncertain' | 'total_missing'

/**
 * queued = wartet, processing = wird gelesen, classifying = gelesen und einem Bon zugeordnet,
 * die Positionen werden gerade eingeordnet, done = fertig, error = Lesen fehlgeschlagen.
 */
export type PhotoStatus = 'queued' | 'processing' | 'classifying' | 'done' | 'error'

/** Hinweis beim Upload, wie ein Foto zum vorherigen steht. */
export type GroupHint = 'auto' | 'continue' | 'new'

/** ok = Summe stimmt und alles lesbar; check = bitte ansehen. */
export type ReceiptStatus = 'ok' | 'check'

/**
 * Gründe, warum ein Bon nachgesehen werden sollte (`receiptStatus` in server/logic.ts), in dieser
 * Reihenfolge. pending = wird noch gelesen oder eingeordnet (kein Grund für „check“);
 * duplicate = (möglicherweise) doppelt, zählt nicht mit; foreign_currency = Beträge nicht in Euro
 * und noch kein Euro-Betrag eingetragen, zählt nicht mit; date_missing = kein Datum auf dem Bon
 * (zählt auf dem geschätzten Datum); date_uncertain = Ziffern fehlen oder mehrere Lesarten möglich;
 * date_implausible = gedrucktes Datum liegt nach der Aufnahme oder mehr als 400 Tage davor.
 */
export type ReceiptReason =
  | 'pending'
  | 'duplicate'
  | 'foreign_currency'
  | 'no_items'
  | 'no_total'
  | 'sum_mismatch'
  | 'date_missing'
  | 'date_uncertain'
  | 'date_implausible'

/**
 * Woher das Datum eines Bons stammt: printed = vom Bon; user = vom Nutzer gesetzt oder bestätigt;
 * photo = Aufnahmedatum laut EXIF; file = Änderungsdatum der Datei im Browser; upload = Tag des
 * Hochladens (Ortszeit). photo, file und upload heißen in der Oberfläche „geschätzt“.
 */
export type DateSource = 'printed' | 'user' | 'photo' | 'file' | 'upload'

/** Problem mit dem Datum; null = Datum ist sicher. */
export type DateIssue = 'missing' | 'uncertain' | 'implausible'

/** sure = sicher doppelt (gleiche TSE-Nummer o. Ä.); possible = möglicherweise doppelt. */
export type DuplicateMatch = 'sure' | 'possible'

export interface Photo {
  id: number
  /** Position innerhalb des Bons, ab 0. null solange nicht zugeordnet. */
  position: number | null
  status: PhotoStatus
  error: string | null
  /**
   * Modellfassung (höchstens 2000 × 4000 px, genau das Bild, das das Modell bekommt), z. B. /api/photos/12/image –
   * für Fotobetrachter, Ausschnitte, Duplikat-Vergleich und große Fotos (PLAN.md Abschnitt 24)
   */
  imageUrl: string
  /** kleine Vorschau für Listen, Warteschlange und kleine Vorschaubilder, z. B. /api/photos/12/preview */
  previewUrl: string
  reading: PhotoReading
  /** Upload, aus dem das Foto stammt (photos.batch_id) */
  batchId: string
  /** Das Foto zeigt den Kopf bzw. die Summe des Bons (laut Lesung); null = noch nicht gelesen */
  hasHeader: boolean | null
  hasTotal: boolean | null
  /** Aufnahmezeit laut EXIF, „YYYY-MM-DDTHH:MM:SS“ in Ortszeit der Kamera (ggf. mit Offset); null = keine */
  takenAt: string | null
  /** Aufnahmezeitpunkt als ISO-Zeitpunkt (EXIF, sonst Dateidatum aus dem Browser); null = keiner */
  capturedAt: string | null
  /** gelesene Zeilen auf dem Foto, auch die als doppelt ausgeblendeten */
  lineCount: number
}

/** Welches Modell ein Foto gelesen hat und ob nachgelesen wurde. */
export interface PhotoReading {
  /** Modell, dessen Ergebnis gilt; null bei Fotos, die vor dieser Angabe gelesen wurden. */
  model: string | null
  /** Modell, das nachgelesen hat; null = nicht nachgelesen. */
  rereadModel: string | null
  rereadReasons: RereadReason[]
  /** Welche Lesung gilt; null = nicht nachgelesen. */
  winner: 'first' | 'reread' | null
  /** Nachlesen ist fehlgeschlagen; es gilt die erste Lesung. */
  rereadError: string | null
  /** Unterschiede zwischen der gültigen und der anderen Lesung (leer ohne Nachlesen). */
  differences: ReadingDifference[]
  /**
   * Später nachgelesen (PLAN.md Abschnitt 22): Die angeschnittene erste oder letzte Zeile hat kein Nachbarfoto
   * übernommen. Es gilt die erste Lesung; nur diese Zeile bekommt den Preis der zweiten, wenn `adopted`. null = nein.
   */
  catchUp: CatchUpReading | null
}

export interface CatchUpReading {
  /** top = erste Zeile (das Foto darüber fehlte), bottom = letzte Zeile (das Foto darunter fehlte) */
  edge: 'top' | 'bottom'
  /** Position dieser Zeile; null, wenn es sie nicht mehr gibt */
  itemId: number | null
  rawText: string | null
  /** true = Für die Zeile gilt der Preis der zweiten Lesung */
  adopted: boolean
  /** Preis der ersten Lesung (vor dem Nachlesen) */
  firstCents: number | null
  /** Preis der zweiten Lesung; null, wenn sie die Zeile nicht hat */
  secondCents: number | null
}

export interface ReadingDifference {
  /**
   * price = Zeile in beiden Lesungen, anderer Preis; missing = Zeile nur in der anderen Lesung;
   * extra = Zeile nur in der gültigen Lesung; total = andere gedruckte Summe.
   */
  kind: 'price' | 'missing' | 'extra' | 'total'
  /** Position der gültigen Lesung, falls vorhanden. */
  itemId: number | null
  rawText: string | null
  /** Betrag in der gültigen Lesung (null = fehlt dort). */
  cents: number | null
  /** Betrag in der anderen Lesung (null = fehlt dort). */
  otherCents: number | null
}

/** Woher ein Bon stammt: photo = von Fotos gelesen, manual = ohne Bon von Hand eingetragen (PLAN.md Abschnitt 27). */
export type ReceiptOrigin = 'photo' | 'manual'

export interface ReceiptSummary {
  id: number
  /**
   * manual = Einkauf ohne Bon, von Hand eingetragen: keine Fotos, keine gedruckte Summe (`printedTotalCents` immer
   * null, nie der Grund `no_total`), Datum immer vom Nutzer. Lässt sich nicht zusammensetzen oder trennen.
   */
  origin: ReceiptOrigin
  merchant: string | null
  /** Kaufdatum laut Bon. */
  date: string | null
  /** Auf dem Bon gedruckte Summe, falls gelesen. */
  printedTotalCents: number | null
  /** Summe aller gelesenen Zeilen (Artikel, Rabatte, Pfand, Leergut) – Grundlage der Summenprüfung. */
  itemsTotalCents: number
  /** Anzahl der Artikel (ohne Rabatt-, Pfand- und Leergutzeilen). */
  itemCount: number
  photoCount: number
  /** Artikel ohne Kategorie plus Rabatte mit unklarem Bezug. */
  unclassifiedCount: number
  /** Positionen mit etwas Offenem (Kategorie, Bezug oder unsichere Gesundheit), jede einmal – „N offen“. */
  openCount: number
  /** Zeilen mit ReadStatus uncertain oder unreadable. */
  problemCount: number
  status: ReceiptStatus
  /** Kurzer deutscher Satz, warum status = check ist; sonst null. */
  statusReason: string | null
  /** Alle Gründe zum Nachsehen (leer = alles in Ordnung). */
  reasons: ReceiptReason[]
  /** null bei Bons, die vor dieser Angabe angelegt wurden */
  dateSource: DateSource | null
  dateIssue: DateIssue | null
  /** Bon, von dem dieser (möglicherweise) ein Duplikat ist; null = keiner */
  duplicateOf: number | null
  /** ISO-Code der Belegwährung, z. B. "EUR" oder "CZK"; null = nicht gelesen (gilt als Euro) */
  currency: string | null
  /**
   * Zählt in der Auswertung mit: kein (möglicher) Duplikat, Beträge in Euro oder schon umgerechnet.
   * Solange nicht, sind die Beträge des Bons in der Belegwährung. Ob etwas ausgeschlossen ist, sagen
   * die Felder darunter.
   */
  counted: boolean
  /** Schalter „Ganzen Bon ausschließen“ ist an (PLAN.md Abschnitt 14). */
  excluded: boolean
  /**
   * Der Bon zählt gar nicht im Haushaltsbuch, auch nicht als Bon: Schalter an oder alle Artikel
   * in „Ausgeschlossen“.
   */
  fullyExcluded: boolean
  /**
   * Teil von `itemsTotalCents`, der nicht ins Haushaltsbuch geht: ausgeschlossene Artikel mit ihren
   * Rabatten, ihrem Pfand und ihrem Anteil an Rabatten auf den ganzen Einkauf; bei einem ganz
   * ausgeschlossenen Bon alle Zeilen. 0 = nichts ausgeschlossen.
   */
  excludedCents: number
  /** Artikel in der Kategorie „Ausgeschlossen“ */
  excludedItemCount: number
  /**
   * „Teil fehlt?“ (PLAN.md Abschnitt 19): top = das erste Foto zeigt keinen Kopf (Anfang fehlt), bottom = keine
   * Summe (Ende fehlt), both = beides (Mittelteil), null = Kopf und Summe vorhanden. Bei einem Teil gilt die
   * gedruckte Summe für Zeilen auf einem anderen Foto; eine Abweichung ist dann kein Lesefehler.
   */
  missingPart: 'top' | 'bottom' | 'both' | null
}

/** Teil einer Bon-Zeile, der nicht ins Haushaltsbuch geht (Bon-Detail). */
export interface ExcludedLine {
  itemId: number
  /** ausgeschlossener Teil von `priceCents`; gleich dem Preis = ganze Zeile, sonst anteilig (Bon-Rabatt) */
  cents: number
}

/** Der andere Bon bei einem (möglichen) Duplikat. */
export interface DuplicateInfo {
  receiptId: number
  merchant: string | null
  date: string | null
  /** gedruckte Summe, sonst Summe der Zeilen */
  totalCents: number
  match: DuplicateMatch
  /** erstes Foto des anderen Bons; null = keins */
  photoUrl: string | null
  /** erstes Foto dieses Bons, damit beide nebeneinander stehen können; null = keins */
  ownPhotoUrl: string | null
}

/** Angaben zum Nachsehen von Datum, Duplikat und Währung (Bon-Detail und Prüfliste). */
export interface ReceiptChecks {
  /** Datum wie gedruckt, fehlende Ziffern als "?" */
  dateText: string | null
  /**
   * Mögliche Daten zum Auswählen: bei date_uncertain die verbliebenen Lesarten (z. B. 06., 16.,
   * 26.), bei date_implausible die gedruckten Lesarten außerhalb des erlaubten Zeitraums.
   */
  dateCandidates: string[]
  /** Aufnahmetag des ersten Fotos (Bezug für die Plausibilität und Schätzung) */
  capturedOn: string | null
  /** Woher der Aufnahmetag stammt */
  capturedSource: 'photo' | 'file' | 'upload' | null
  duplicate: DuplicateInfo | null
  /** Abgebuchter Euro-Betrag bei Fremdwährung; null = noch nicht umgerechnet */
  euroCents: number | null
  /** Gedruckte Summe in der Belegwährung (bei umgerechneten Bons; sonst null) */
  originalTotalCents: number | null
}

export interface Item {
  id: number
  receiptId: number
  /** Foto, auf dem die Zeile steht; null bei einem Eintrag von Hand (Bon ohne Fotos) */
  photoId: number | null
  /** Text genau wie auf dem Bon. */
  rawText: string
  /** Vom Modell ausgeschriebener Produktname. */
  name: string
  priceCents: number
  quantity: number | null
  /** Betrag in der Belegwährung, wenn der Bon in Euro umgerechnet wurde (priceCents ist dann Euro); sonst null */
  originalPriceCents: number | null
  categoryId: number | null
  /** Vermutung des Modells, wenn es für eine Zuordnung zu unsicher war. */
  suggestedCategoryId: number | null
  /** 0..1, Sicherheit der Vermutung bzw. Zuordnung. */
  confidence: number | null
  readStatus: ReadStatus
  /** Hinweis des Modells zur Zeile, z. B. "Preis verwischt". */
  note: string | null
  /**
   * Zeilenart. Rabatte, Pfand und Leergut haben keine eigene Kategorie (`categoryId` ist null);
   * Rabatte zählen in der Auswertung bei ihrem Artikel, Pfand und Leergut als eigener Saldo.
   */
  kind: LineKind
  /** Rabatt/Pfand: Artikel, zu dem die Zeile gehört (bei linkScope = item). */
  parentId: number | null
  /** Rabatt/Pfand: Bezug; null bei Artikeln und Leergut. */
  linkScope: LinkScope | null
  linkSource: LinkSource | null
  /** Herkunft der Kategorie; null = unklassifiziert oder vor dieser Angabe eingeordnet. */
  categorySource: CategorySource | null
  /** null = vor Schema v3 gelesen oder von Hand angelegt */
  nameSource: NameSource | null
  textStatus: TextStatus | null
  priceStatus: PriceStatus | null
  /** Gesundheit; null = offen oder noch nicht eingestuft (Rabatte, Pfand und Leergut immer null) */
  health: Health | null
  healthSource: HealthSource | null
  /** Vorschlag des Modells, wenn es für die Gesundheit zu unsicher war (dann ist `health` null = offen). */
  suggestedHealth: Health | null
  /** 0..1, Sicherheit des Modells für die Gesundheit bzw. den Vorschlag; null bei Regel, Nutzer oder ohne Angabe. */
  healthConfidence: number | null
  /**
   * Produktart: grober Gattungsbegriff ohne Marke, Siegel und Menge, z. B. „H-Milch“ (vom Modell, aus
   * demselben Aufruf wie die Kategorie; per Regel eingeordnete Positionen übernehmen sie). null = keine.
   */
  productType: string | null
}

export interface ReceiptDetail extends ReceiptSummary, ReceiptChecks {
  time: string | null
  /**
   * Die Summe weicht genau um die Rabatte ab (ohne sie ergäben die Zeilen die gedruckte Summe, und jeder Rabatt gehört
   * zu einem Artikel): Wahrscheinlich sind die Rabatte in den gelesenen Preisen schon abgezogen und zählen doppelt.
   * `cents` = Summe der Rabatte (positiv), `count` = ihre Zahl. null = trifft nicht zu. Beheben mit
   * `POST /receipts/:id/discounts-included`.
   */
  discountsIncluded: { cents: number; count: number } | null
  /** Angaben aus dem Lese-Schema v3; null bei älteren Bons oder wenn nicht gelesen. */
  merchantType: MerchantType | null
  /** Datum wie gedruckt, fehlende Ziffern als "?" */
  dateText: string | null
  dateStatus: DateStatus | null
  receiptNumber: string | null
  tseNumber: string | null
  photos: Photo[]
  items: Item[]
  /** Zeilen, die ganz oder anteilig nicht ins Haushaltsbuch gehen; Summe = `excludedCents` */
  excludedLines: ExcludedLine[]
  /** Wie der Bon aus seinen Fotos zusammengesetzt ist (Teile eines langen Bons, PLAN.md Abschnitt 19) */
  composition: ReceiptComposition
}

// ---- Teile eines langen Bons zusammensetzen (PLAN.md Abschnitt 19) ------------------------------

/**
 * Zustand einer Verbindung zwischen zwei Fotos (oberes über unterem):
 * auto = sicher erkannt und schon zusammengesetzt (rückgängig über „Ab hier trennen“);
 * suggested = Vorschlag, nichts zusammengesetzt (Prüfliste);
 * confirmed = vom Nutzer zusammengesetzt (Vorschlag bestätigt, von Hand zusammengeführt, beim Upload
 * „Fortsetzung“ gewählt); rejected = vom Nutzer abgelehnt oder getrennt – wird nie wieder vorgeschlagen
 * und nie automatisch verbunden.
 */
export type PartLinkStatus = 'auto' | 'suggested' | 'confirmed' | 'rejected'

/**
 * Was außer den gleichen Zeilen für die Verbindung spricht: header_top = das obere Teil beginnt mit dem
 * Kopf des Bons; total_bottom = das untere Teil hat die Summe; same_merchant = beide nennen denselben
 * Händler; capture_time = beide Fotos höchstens 15 Minuten nacheinander aufgenommen; same_upload = im
 * selben Upload; continue_hint = beim Upload „Fortsetzung“ gewählt.
 */
export type PartLinkReason = 'header_top' | 'total_bottom' | 'same_merchant' | 'capture_time' | 'same_upload' | 'continue_hint'

/**
 * sure = mindestens 2 gleiche Artikelzeilen in Folge an der Schnittkante (ab 8 Zeilen darf eine je
 * angefangene 8 falsch gelesen sein); weak = nur eine gleiche Zeile oder ein anders gelesener Preis in
 * einer kurzen Überlappung. null = keine gemeinsame Zeile (nur bei Verbindungen von Hand).
 */
export type PartLinkStrength = 'sure' | 'weak'

/** Eine Bon-Zeile an der Schnittkante. */
export interface PartLinkLine {
  /** Position; null, wenn es sie nicht mehr gibt */
  itemId: number | null
  /** Zeilennummer auf dem Foto (ab 0) */
  lineNo: number
  rawText: string
  priceCents: number
}

/**
 * Dieselbe Bon-Zeile auf beiden Fotos; die untere wird beim Zusammensetzen als doppelt ausgeblendet, die
 * Lesung oben zählt.
 */
export interface PartLinkPair {
  upper: PartLinkLine
  lower: PartLinkLine
  /** true = dieselbe Zeile (Preis gleich, Text höchstens leicht anders gelesen); false = an derselben Stelle, aber deutlich anders */
  exact: boolean
  /** Text genau gleich gelesen (unsichtbare Zeichen wie das weiche Trennzeichen U+00AD zählen nicht) */
  sameText: boolean
  samePrice: boolean
}

/**
 * Summen nach dem Zusammensetzen: gedruckte Summe gegen die Zeilen ohne die doppelten, dazu die Summe der
 * doppelten Zeilen – je für alle Zeilen und für die Ausgaben (ohne Pfand und Leergut; Rabatte zählen mit).
 */
export interface PartLinkSumCheck {
  /** gedruckte Summe (vom unteren Teil, sonst vom oberen); null = keine gelesen */
  printedCents: number | null
  /** Summe aller Zeilen beider Bons ohne die doppelten */
  linesCents: number
  /** printedCents − linesCents; 0 = stimmt; null ohne gedruckte Summe */
  differenceCents: number | null
  /** so viele Zeilen werden als doppelt ausgeblendet */
  hiddenLines: number
  /** Summe der doppelten Zeilen („mit ihnen wären es …“) */
  hiddenCents: number
  /** Ausgaben ohne die doppelten Zeilen (ohne Pfand und Leergut) */
  spendingCents: number
  /** Ausgaben in den doppelten Zeilen – so viel zählt doppelt, solange die Teile getrennt sind */
  hiddenSpendingCents: number
}

/** Ein Foto einer Verbindung mit dem Bon, zu dem es gerade gehört. */
export interface PartLinkPhoto {
  photoId: number
  /** wie `Photo.imageUrl` und `Photo.previewUrl` */
  imageUrl: string
  previewUrl: string
  /** Upload des Fotos */
  batchId: string
  /** Das Foto zeigt den Kopf bzw. die Summe (laut Lesung) */
  hasHeader: boolean
  hasTotal: boolean
  /** wie `Photo.takenAt` und `Photo.capturedAt` */
  takenAt: string | null
  capturedAt: string | null
  /** Zeilen auf dem Foto */
  lineCount: number
  /** null, wenn das Foto (noch) keinem Bon zugeordnet ist */
  receiptId: number | null
  merchant: string | null
  date: string | null
  /** Das Datum ist nur geschätzt (Aufnahme, Datei oder Upload), steht nicht auf dem Bon */
  dateEstimated: boolean
  /** gedruckte Summe des Bons; null = keine gelesen */
  printedTotalCents: number | null
  /** Summe der sichtbaren Zeilen des Bons */
  itemsTotalCents: number
  photoCount: number
  missingPart: ReceiptSummary['missingPart']
}

/**
 * Wer zwei Fotos verbunden hat: auto = die App (sicher erkannt); user = der Nutzer (Vorschlag bestätigt,
 * von Hand zusammengeführt, „Fortsetzung“); user_no_overlap = der Nutzer, obwohl keine Zeile auf beiden Fotos steht.
 */
export type PartLinkOrigin = 'auto' | 'user' | 'user_no_overlap'

/** Verbindung zweier Fotos eines langen Bons (Tabelle part_links). */
export interface PartLink {
  id: number
  status: PartLinkStatus
  /** bei auto und confirmed; null bei Vorschlägen und abgelehnten */
  origin: PartLinkOrigin | null
  upper: PartLinkPhoto
  lower: PartLinkPhoto
  /** passende Zeilenpaare in Bon-Reihenfolge */
  pairs: PartLinkPair[]
  /** Paare mit gleicher Zeile (exact) */
  matchedLines: number
  strength: PartLinkStrength | null
  reasons: PartLinkReason[]
  /** Rangfolge unter Kandidaten: gleiche Zeilen plus halb so viel je anders gelesene; höher = sicherer */
  score: number
  /** erkannt am (UTC, „YYYY-MM-DD HH:MM:SS“) */
  createdAt: string
  /** bestätigt, abgelehnt oder getrennt am (UTC); null = noch nicht vom Nutzer entschieden */
  decidedAt: string | null
  /**
   * Summenprüfung nach dem Zusammensetzen. Bei auto/confirmed ist der Bon schon zusammengesetzt; dann die
   * Summe des ganzen Bons.
   */
  sumCheck: PartLinkSumCheck
}

/** Nahtstelle zwischen zwei aufeinanderfolgenden Fotos eines Bons. */
export interface ReceiptSeam {
  /** Verbindung in part_links; null bei Bons von vor dieser Angabe ohne gespeicherte Verbindung */
  linkId: number | null
  upperPhotoId: number
  lowerPhotoId: number
  origin: PartLinkOrigin
  pairs: PartLinkPair[]
  reasons: PartLinkReason[]
  strength: PartLinkStrength | null
  /** verbunden am (UTC); null ohne gespeicherte Verbindung */
  createdAt: string | null
  /** vom Nutzer bestätigt am (UTC); null = automatisch */
  decidedAt: string | null
  /** so viele Zeilen blendet diese Nahtstelle als doppelt aus (die unteren der Paare, ggf. eine angeschnittene oben) */
  hiddenLines: number
}

export interface ReceiptComposition {
  /** Fotos von oben nach unten */
  photoIds: number[]
  /** je Nahtstelle (zwischen photoIds[i] und photoIds[i + 1]) */
  seams: ReceiptSeam[]
  /** Summen des ganzen Bons mit und ohne die doppelten Zeilen */
  sumCheck: PartLinkSumCheck
  /** offene Vorschläge, bei denen dieser Bon ein Teil ist (`GET /links?status=suggested`) */
  suggestedLinkIds: number[]
}

/** Ein Bon im Dialog „Mit anderem Bon zusammensetzen“ (`GET /receipts/:id/merge-candidates`). */
export interface MergeCandidate {
  receiptId: number
  merchant: string | null
  date: string | null
  /** Das Datum ist nur geschätzt (steht nicht auf dem Bon) */
  dateEstimated: boolean
  printedTotalCents: number | null
  itemsTotalCents: number
  photoCount: number
  missingPart: ReceiptSummary['missingPart']
  /** erstes Foto des Kandidaten */
  photoUrl: string | null
  /** wohin der geöffnete Bon käme (wie `MergePreview.placement`) */
  placement: 'above' | 'below'
  basis: MergePreview['basis']
  /** gleiche Zeilen an der Schnittkante in dieser Richtung */
  matchedLines: number
  strength: PartLinkStrength | null
  sameMerchant: boolean
  /** Abstand der Aufnahmezeit an der Schnittkante in Sekunden; null ohne Zeiten */
  captureGapSeconds: number | null
  /** Diese Nahtstelle hat der Nutzer abgelehnt oder getrennt („von dir getrennt“) */
  rejected: boolean
}

/** Vorschau „Mit anderem Bon zusammenführen“: Richtung und passende Zeilen, bevor bestätigt wird. */
export interface MergePreview {
  receiptId: number
  withReceiptId: number
  upperReceiptId: number
  lowerReceiptId: number
  /** die beiden Fotos an der Schnittkante: letztes des oberen, erstes des unteren Bons */
  upper: PartLinkPhoto
  lower: PartLinkPhoto
  /** Diese Nahtstelle hat der Nutzer schon einmal abgelehnt oder getrennt */
  rejected: boolean
  /** wohin der geöffnete Bon (`receiptId`) kommt */
  placement: 'above' | 'below'
  /**
   * Woran die Richtung erkannt wurde: overlap = gleiche Zeilen nur in dieser Richtung; header = nur ein Teil
   * zeigt den Kopf (kommt nach oben); total = nur ein Teil hat die Summe (kommt nach unten); default =
   * nichts davon, der geöffnete Bon wird unten angehängt; user = Reihenfolge vom Nutzer vorgegeben (`upper=`).
   */
  basis: 'overlap' | 'header' | 'total' | 'default' | 'user'
  pairs: PartLinkPair[]
  matchedLines: number
  strength: PartLinkStrength | null
  reasons: PartLinkReason[]
  sumCheck: PartLinkSumCheck
}

/** Ein Eintrag der Warteschlange: fertiger Bon oder noch nicht zugeordnetes Foto. */
export type QueueEntry =
  /** classifying: Positionen des Bons werden gerade eingeordnet. */
  | { kind: 'receipt'; receipt: ReceiptSummary; classifying: boolean }
  | { kind: 'photo'; photo: Photo }

export interface QueueResponse {
  photosTotal: number
  photosDone: number
  /** Fotos, die gerade gelesen oder eingeordnet werden (höchstens `parallel`). */
  photosActive: number
  /** So viele Fotos verarbeitet der Server gleichzeitig (AI_PARALLEL, Standard 3). */
  parallel: number
  /** true, solange noch Fotos gelesen oder eingeordnet werden oder das Nachtragen läuft. */
  busy: boolean
  /** Neueste zuerst; enthält die Uploads der letzten 24 Stunden plus alles Offene. */
  entries: QueueEntry[]
  /** Gesundheit nachtragen: laufend oder vor Kurzem fertig (wie `GET /health/fill`); null = keins */
  healthFill: HealthFillSummary | null
  /**
   * Verbindungen zwischen Fotos der Uploads in der Liste (alle Zustände, Abschnitt „Aus mehreren Fotos“);
   * Vorschläge nur, solange sie aktuell sind.
   */
  joins: PartLink[]
}

/** Eine Nachbarzeile auf dem Bon, als Zusammenhang in der Prüfliste. */
export interface ReviewNeighbor {
  rawText: string
  name: string
  priceCents: number
  kind: LineKind
}

/**
 * Foto einer Frage in der Prüfliste mit dem, was der Ausschnitt braucht. Ohne bekannte Lage der Zeile
 * (`ReviewItem.mark`) wird er aus Zeilennummer, Zeilenzahl, Kopf und Summe geschätzt (PLAN.md Abschnitt 20).
 */
export interface ReviewPhoto {
  id: number
  /** z. B. /api/photos/12/image */
  url: string
  /** Zeilen der Lesung dieses Fotos (alle Zeilenarten, auch doppelte) */
  lineCount: number
  /** Das Foto zeigt den Kopf bzw. die Summe des Bons (laut Lesung, wie `Photo.hasHeader`/`hasTotal`) */
  hasHeader: boolean
  hasTotal: boolean
}

export interface ReviewItem extends Item {
  merchant: string | null
  merchantType: MerchantType | null
  date: string | null
  /** Zeile davor und danach auf dem Bon (sichtbare Zeilen, ohne Überlappung). */
  before: ReviewNeighbor | null
  after: ReviewNeighbor | null
  /**
   * Foto, auf dem die Zeile steht, und ihre Nummer darauf (ab 0, in der Reihenfolge der Lesung); beide null,
   * wenn die Position nicht aus der Lesung stammt (von Hand angelegt) oder das Foto fehlt.
   */
  photo: ReviewPhoto | null
  lineNo: number | null
  /**
   * Lage der Zeile auf dem Foto für Markierung und genauen Ausschnitt (PLAN.md Abschnitt 21); null, solange
   * sie nicht bekannt oder nicht plausibel ist – dann wird geschätzt, ohne Markierung.
   */
  mark: LineMark | null
}

/**
 * Positionen mit gleichem Bon-Text (gleicher Regelschlüssel), bei denen etwas offen ist: die Kategorie
 * (`categoryId` null), die Gesundheit (`health` null mit `suggestedHealth`) oder beides, z. B.
 * „3× Bio-H-Vollmilch“. Eine Karte je Gruppe.
 */
export interface ReviewGroup {
  /** Regelschlüssel des Bon-Texts */
  key: string
  /** neueste zuerst; die erste ist der Vertreter der Gruppe */
  items: ReviewItem[]
}

/** Frage „Zu welchem Artikel gehört der Rabatt?“ */
export interface ReviewLink {
  discount: ReviewItem
  /** Artikel davor bzw. danach auf dem Bon (null = keiner) */
  previous: Item | null
  next: Item | null
  /** Vorschlag der App; null = keiner */
  suggestion: 'previous' | 'next' | 'receipt' | null
}

/** Bon zum Nachsehen in der Prüfliste (Datum, Duplikat oder Währung). */
export interface ReviewReceipt extends ReceiptSummary, ReceiptChecks {
  /** erstes Foto des Bons */
  photoUrl: string | null
  /** alle gelesenen Fotos des Bons von oben nach unten (Ausschnitt mit Kopf, Summe oder Datum) */
  photos: ReviewPhoto[]
}

export interface ReviewResponse {
  groups: ReviewGroup[]
  links: ReviewLink[]
  /** Bons mit Gründen, die sich in der Prüfliste lösen lassen (Duplikat, Währung, Datum) */
  receipts: ReviewReceipt[]
  /** Vorschläge, zwei Teile eines langen Bons zusammenzusetzen (wie `GET /links?status=suggested`) */
  joins: PartLink[]
  /**
   * Offene Einträge insgesamt – Zähler in der Navigation: Positionen mit offener Kategorie, offener
   * Gesundheit oder beidem (jede Position einmal), Rabattfragen, Bons und Vorschläge zum Zusammensetzen.
   */
  openCount: number
  /** Positionen mit offener Kategorie bzw. offener Gesundheit (eine Position kann in beiden zählen) */
  categoryOpenCount: number
  healthOpenCount: number
  /**
   * Positionen in „Sonstiges“, die der Nutzer nicht selbst so eingeordnet hat. „Sonstiges neu
   * prüfen“ legt sie mit einem neuen Vorschlag wieder in die Prüfliste.
   */
  otherRecheckCount: number
  /** Bestand ohne Gesundheit oder Produktart (Knopf „Gesundheit und Produktart nachtragen“) */
  healthMissing: HealthMissing
}

export interface CategoryAmount {
  /** null = unklassifiziert */
  categoryId: number | null
  cents: number
}

/**
 * Wie weit ein ganzer Kalendermonat erfasst ist (`recordedFrom` = Tag des ersten gültigen Bons, „heute“ in `TZ`):
 * - `before`: endet vor dem ersten Bon, nichts erfasst
 * - `started`: die Erfassung begann in diesem Monat nach dem 1. (der Monat ist nicht ganz erfasst)
 * - `complete`: vorbei und ganz erfasst
 * - `running`: enthält heute (Beträge „bisher“)
 * - `future`: beginnt nach heute
 */
export type MonthCoverage = 'before' | 'started' | 'complete' | 'running' | 'future'

export interface MonthStats {
  /** YYYY-MM */
  month: string
  /** Ausgaben wie `StatsResponse.totalCents`; bei `span: 'part'` nur die Tage im Zeitraum */
  totalCents: number
  /** Bons, die mitzählen (ohne ganz ausgeschlossene); bei `span: 'part'` nur die im Zeitraum */
  receiptCount: number
  byCategory: CategoryAmount[]
  /**
   * Lage zum Zeitraum: `whole` = ganz darin; `part` = nur zum Teil (eigener Zeitraum, der nicht am 1. beginnt
   * oder nicht am Monatsletzten endet), Beträge nur für die Tage im Zeitraum; `outside` = vor dem Zeitraum,
   * nur damit es mindestens sechs Monate sind (ganzer Monat). Die Summe über alle Monate mit `whole` und
   * `part` ist `StatsResponse.totalCents`.
   */
  span: 'whole' | 'part' | 'outside'
  coverage: MonthCoverage
  /**
   * Zählt im Schnitt `StatsResponse.average`: ganz im Zeitraum, `complete` und mindestens ein Bon (ein ganzer
   * Monat ohne Bon war vermutlich nicht erfasst, keine Ausgaben von 0 €).
   */
  inAverage: boolean
  /**
   * Ausgaben im selben Monat ein Jahr früher (ganzer Monat, auch wenn er vor dem Zeitraum liegt); null, wenn
   * jener Monat nicht `complete` war oder keinen Bon hatte (wie beim Schnitt).
   */
  yearAgoCents: number | null
}

/** Schnitt je Monat über die Monate mit `MonthStats.inAverage`. */
export interface MonthlyAverage {
  /** Summe dieser Monate ÷ ihre Zahl, auf ganze Cent gerundet */
  cents: number
  monthCount: number
}

/** Ausgaben bei einem Händler im Zeitraum. */
export interface MerchantStat {
  /**
   * Händler wie auf der Positionen-Seite (`merchantOf` in shared/positions.ts: Name ohne Leerzeichen am Rand,
   * ohne Namen „Unbekannter Händler“), also auch der Wert für den Filter `haendler`
   */
  merchant: string
  /** Ausgaben wie `totalCents` */
  cents: number
  /** Bons, die mitzählen */
  receiptCount: number
}

/** Derselbe Zeitraum ein Jahr früher (`StatsResponse.yearBefore`). */
export interface YearBefore {
  from: string
  to: string
  /** Ausgaben wie `totalCents` */
  totalCents: number
  /** true = nur bis zum gleichen Tag des Vorjahres, weil der gewählte Zeitraum noch läuft */
  partial: boolean
  /** true = damals schon ganz erfasst (erster Bon spätestens am `from`); sonst ist der Vergleich unvollständig */
  complete: boolean
}

/**
 * Ein Monat mit Bons für das Zeitraum-Panel und „Alles“ (`GET /months`, PLAN.md Abschnitt 25): Ausgaben wie
 * `StatsResponse.totalCents` für genau diesen Monat. Nur Monate mit mindestens einem gültigen Bon
 * (`COUNTED_SQL`, auch wenn er ganz ausgeschlossen ist – dann 0).
 */
export interface MonthTotal {
  /** YYYY-MM */
  month: string
  totalCents: number
}

/** Ein Produkt = alle Artikel mit demselben Regelschlüssel (normalisierter Bon-Text). */
export interface ProductStat {
  /** Regelschlüssel des Bon-Texts */
  key: string
  /** häufigster Name */
  name: string
  /** häufigste Kategorie; null = unklassifiziert */
  categoryId: number | null
  count: number
  /** bezahlt, nach Rabatten */
  cents: number
  /** durch Rabatte gespart */
  savedCents: number
}

export interface StatsResponse {
  from: string
  to: string
  /** Ausgaben: Artikel nach Rabatten, ohne Pfand und Leergut, ohne Ausgeschlossenes */
  totalCents: number
  /** Bons, die mitzählen (ohne ganz ausgeschlossene) */
  receiptCount: number
  /** Artikel, die mitzählen */
  itemCount: number
  unclassifiedCents: number
  /** Artikel ohne Kategorie plus Rabatte mit unklarem Bezug */
  unclassifiedCount: number
  byCategory: CategoryAmount[]
  /** Pfand: bezahlt (positiv) und zurück (Leergut, positiv); zählt nicht als Ausgabe. */
  depositPaidCents: number
  depositReturnedCents: number
  /** Summe aller Rabatte (positiv); Stornozeilen zählen nicht als Ersparnis. */
  savedCents: number
  /**
   * Jeder Monat des Zeitraums, älteste zuerst, mindestens aber die sechs Monate bis einschließlich des Monats
   * von `to` (die davor mit `span: 'outside'`). Ein einzelner Monat liefert also wie früher sechs Monate.
   */
  months: MonthStats[]
  /** nach Regelschlüssel gruppiert, häufigste zuerst */
  topProducts: ProductStat[]
  /**
   * Ausgeschlossen (PLAN.md Abschnitt 14), geht in keine Summe und kein Diagramm ein: Betrag und Zahl
   * der Positionen wie auf der Positionen-Seite mit Filter „Ausgeschlossen“ (ohne Pfand), dazu die
   * ganz ausgeschlossenen Bons.
   */
  excludedCents: number
  excludedCount: number
  excludedReceiptCount: number
  /**
   * Vergleich mit dem Vormonat (nur, wenn der Zeitraum genau ein Monat ist): Läuft der Monat noch, der
   * Vormonat bis zum gleichen Tag (am 28.11. der 1.–28.10., `partial`), sonst der ganze Vormonat.
   * null = kein Monatszeitraum.
   */
  previous: PreviousPeriod | null
  /** Gesundheit für den Teaser in der Übersicht (dieselben Zahlen wie `GET /health`) */
  health: HealthTotals
  /**
   * Schnitt je Monat im Zeitraum (PLAN.md Abschnitt 26): nur ganze, vergangene, ganz erfasste Monate mit
   * mindestens einem Bon (`MonthStats.inAverage`); ohne den laufenden Monat, den Monat, in dem die Erfassung
   * begann, und angeschnittene Monate. null = kein solcher Monat im Zeitraum.
   */
  average: MonthlyAverage | null
  /** Ausgaben je Händler im Zeitraum, größte zuerst; Summe = `totalCents`, Summe der Bons = `receiptCount` */
  merchants: MerchantStat[]
  /**
   * Derselbe Zeitraum ein Jahr früher; läuft der Zeitraum noch, nur bis zum gleichen Tag (am 3.12.2026 für
   * „Dieses Jahr“ der 1.1.–3.12.2025). null = bis zu dessen Ende war noch nichts erfasst.
   */
  yearBefore: YearBefore | null
  /** Tag des ersten gültigen Bons überhaupt (auch außerhalb des Zeitraums; zählt auch ausgeschlossene); null = keiner */
  recordedFrom: string | null
}

export interface PreviousPeriod {
  from: string
  to: string
  /** Ausgaben wie `totalCents` */
  totalCents: number
  /** true = nur bis zum gleichen Tag, weil der gewählte Monat noch läuft */
  partial: boolean
}

// ---- Gesundheit (PLAN.md Abschnitt 15) -----------------------------------------------------------
// Gerechnet wie die Auswertung (server/counting.ts): Rabatte beim Artikel, Pfand nie, Ausgeschlossenes
// nie, Duplikate und nicht umgerechnete Fremdwährung nie. Die Summe aller fünf Beträge ist `totalCents`
// der Auswertung. Prozente nur aus Bevorzugt + Nicht bevorzugt.

export interface HealthTotals {
  preferredCents: number
  notPreferredCents: number
  /** „Ignoriert“: zählt in allen Summen, nur nicht in den Prozenten */
  ignoredCents: number
  /** offen: das Modell war unsicher, Vorschlag zum Prüfen (zählt nicht in den Prozenten) */
  uncertainCents: number
  /** noch nicht eingestuft, ohne Vorschlag (dazu Rabatte ohne Artikel) */
  openCents: number
  preferredCount: number
  notPreferredCount: number
  ignoredCount: number
  uncertainCount: number
  openCount: number
}

export interface HealthMonth {
  /** YYYY-MM */
  month: string
  preferredCents: number
  notPreferredCents: number
}

export interface HealthCategory {
  /** null = unklassifiziert */
  categoryId: number | null
  preferredCents: number
  notPreferredCents: number
  ignoredCents: number
}

/** Ein Produkt (gleicher Bon-Text) mit Einstufung „Nicht bevorzugt“. */
export interface HealthProduct {
  /** Regelschlüssel des Bon-Texts */
  key: string
  name: string
  /** häufigste Kategorie */
  categoryId: number | null
  /** Käufe im Zeitraum */
  count: number
  cents: number
  merchants: string[]
  /** jüngster Kauf (Detailseite, Ändern) */
  latestItemId: number
}

/** Bestand ohne Gesundheit oder Produktart (Knopf „nachtragen“). */
export interface HealthMissing {
  /** Bons, für die nachgetragen würde (ein Modellaufruf je Bon) */
  receipts: number
  /** Artikel ohne Gesundheit (auch ohne Vorschlag) oder ohne Produktart */
  items: number
  /** geschätzte Kosten nach dem Schnitt der bisherigen Einordnen-Aufrufe; null = keine Grundlage */
  estimateMicroUsd: number | null
}

export interface HealthResponse {
  from: string
  to: string
  totals: HealthTotals
  /** Die sechs Monate bis einschließlich des Monats von `to`, älteste zuerst */
  months: HealthMonth[]
  /** je Kategorie, größter eingestufter Betrag zuerst */
  byCategory: HealthCategory[]
  /** „am meisten nicht bevorzugt“, höchster Betrag zuerst (alle) */
  notPreferred: HealthProduct[]
  missing: HealthMissing
}

// ---- Nachtragen als Auftrag im Hintergrund (server/health-fill.ts) ----------------------------------
// Der Zustand liegt nur im Speicher des Servers; nach einem Neustart gilt wieder, was fehlt.

/** Zustand eines Bons beim Nachtragen: wartet, läuft, fertig, Fehler (Modell hat nicht geantwortet). */
export type HealthFillState = 'waiting' | 'running' | 'done' | 'failed'

export interface HealthFillReceipt {
  receiptId: number
  merchant: string | null
  /** Kaufdatum; null = ohne Datum */
  date: string | null
  state: HealthFillState
  /** gefragte Artikel (beim Start gezählt, beim Abarbeiten neu) */
  items: number
  /** fertig: Artikel, zu denen das Modell etwas geliefert hat */
  rated: number
  /** fertig: davon mit offener Gesundheit (das Modell war unsicher, sie liegen mit Vorschlag in „Prüfen“) */
  uncertain: number
  /** Kosten in Millionstel US-$ (0 = kein Aufruf, z. B. im Mock); null = Preis unbekannt */
  costMicroUsd: number | null
  /** bei Fehler: kurze deutsche Meldung */
  error: string | null
}

/** Fortschritt des Auftrags ohne die Liste der Bons (auch in der Warteschlange). */
export interface HealthFillSummary {
  /** true, solange noch Bons warten oder laufen */
  running: boolean
  /** ISO-Zeitpunkte; `finishedAt` null, solange er läuft */
  startedAt: string
  finishedAt: string | null
  /** Bons insgesamt und davon abgeschlossen (fertig oder Fehler): „3 von 7“ */
  total: number
  finished: number
  /** Summen der fertigen Bons (wie `HealthFillReceipt`) */
  rated: number
  uncertain: number
  failed: number
  /** Kosten bisher in Millionstel US-$, nur Aufrufe mit bekanntem Preis */
  costMicroUsd: number
  /** true, wenn für mindestens einen Bon der Preis unbekannt ist */
  costIncomplete: boolean
}

export interface HealthFillJob extends HealthFillSummary {
  /** in der Reihenfolge der Abarbeitung: neueste Bons zuerst */
  receipts: HealthFillReceipt[]
}

export interface HealthFillStatus {
  /** null = seit dem Start des Servers keiner, oder der letzte ist länger als eine halbe Stunde fertig */
  job: HealthFillJob | null
}

// ---- Gesundheit im Verlauf: Trend-Graph der Übersicht (PLAN.md Abschnitt 15) ------------------------
// Gerechnet in shared/health-trend.ts, Zeilen und Beträge wie `GET /health` (zentrale Zählregel).

/** Wochen (Montag bis Sonntag) oder Kalendermonate */
export type HealthTrendUnit = 'week' | 'month'

/** Ein Punkt des Verlaufs: eine Woche oder ein Monat. */
export interface HealthTrendPoint {
  /** erster Tag (Montag bzw. Monatserster) */
  from: string
  /** letzter Tag (Sonntag bzw. Monatsletzter) */
  to: string
  preferredCents: number
  notPreferredCents: number
  /** bewertete Positionen (Bevorzugt + Nicht bevorzugt) */
  preferredCount: number
  notPreferredCount: number
  /** Anteil „nicht bevorzugt“ an Bevorzugt + Nicht bevorzugt, 0..1; null = nichts bewertet */
  notPreferredShare: number | null
  /** zu wenig bewerteter Betrag (unter `HealthTrendResponse.minCents`): Anteil nur unter Vorbehalt */
  uncertain: boolean
  /** läuft noch (enthält heute) */
  running: boolean
}

/**
 * Tendenz: die letzten `window` Punkte gegen die `window` davor, gewichtet nach Betrag. less/more =
 * weniger/mehr nicht Bevorzugtes, same = Unterschied unter der Schwelle; null = zu wenig Daten.
 */
export interface HealthTrendVerdict {
  direction: 'less' | 'same' | 'more' | null
  /** Zahl der Wochen bzw. Monate je Vergleichszeitraum; 0 = zu wenig Daten */
  window: number
  /** Anteil „nicht bevorzugt“ 0..1 in den letzten bzw. den vorigen `window` Punkten */
  recentShare: number | null
  previousShare: number | null
  /** Index des ersten Punkts der letzten bzw. der vorigen Vergleichsgruppe in `points` */
  recentStart: number | null
  previousStart: number | null
  /**
   * Zu wenig Daten: ab diesem Tag gibt es (bei gleichmäßigem Einkauf) eine Tendenz; null = keine
   * Vorhersage möglich (nichts bewertet oder zu wenig Betrag in den Vergleichszeiträumen).
   */
  readyFrom: string | null
}

export interface HealthTrendResponse {
  from: string
  to: string
  unit: HealthTrendUnit
  /** älteste zuerst; der letzte Punkt enthält das Ende des Zeitraums (höchstens heute) */
  points: HealthTrendPoint[]
  verdict: HealthTrendVerdict
  /** erster Tag mit bewerteten Ausgaben bis zum Ende; null = noch nichts bewertet */
  firstRatedDay: string | null
  /** ab diesem bewerteten Betrag je Punkt gilt der Anteil als sicher */
  minCents: number
  /** Bestand ohne Gesundheit (Knopf „nachtragen“ im Leerzustand) */
  missing: HealthMissing
}

// ---- Request-Bodies -------------------------------------------------------

/** Bezug eines Rabatts oder Pfands festlegen; auto = wieder der App überlassen. */
export type ItemLink = { scope: 'item'; parentId: number } | { scope: 'receipt' } | { scope: 'auto' }

export interface ItemPatch {
  name?: string
  priceCents?: number
  /**
   * null setzt die Position zurück auf unklassifiziert. Nur bei Artikeln. „Ausgeschlossen“ wirkt wie
   * `excluded: true` und wird nie gemerkt.
   */
  categoryId?: number | null
  /**
   * Zuordnung als Regel für denselben Bon-Text merken (Standard: ja, außer bei „Sonstiges“ und
   * „Ausgeschlossen“). Bei „Ausgeschlossen“ lehnt der Server `true` ab. Gilt für Kategorie und
   * Gesundheit, je nachdem, was der Patch ändert.
   */
  remember?: boolean
  /**
   * Gesundheit von Hand (Herkunft `user`, überschreibt danach weder Modell noch Regel). Nur bei
   * Artikeln; ändert nie die Kategorie. Mit `remember` (Standard: ja) gilt sie als Regel für den
   * Bon-Text und für alle anderen Käufe mit diesem Bon-Text, die nicht von Hand eingestuft sind.
   * null = wieder „noch nicht eingestuft“ (nie gemerkt).
   */
  health?: Health | null
  /**
   * true = „Ausschließen“: Kategorie „Ausgeschlossen“, die bisherige Kategorie wird für das
   * Zurücknehmen aufbewahrt. false = „Wieder einbeziehen“: bisherige Kategorie zurück (sonst
   * unklassifiziert). Nur bei Artikeln, nicht zusammen mit categoryId, remember oder applyToSameText.
   */
  excluded?: boolean
  readStatus?: ReadStatus
  /** Nur bei Rabatt und Pfand. */
  link?: ItemLink
  /**
   * Kategorie auch allen anderen Käufen mit demselben Bon-Text (`rule_key`) geben, auch schon
   * zugeordneten, aber nie ausgeschlossenen. Nur zusammen mit categoryId != null (Detailseite einer
   * Position, „merken“); nie mit „Ausgeschlossen“.
   */
  applyToSameText?: boolean
}

/**
 * Mehrere offene Positionen (z. B. eine Gruppe gleicher Bon-Texte) einer Kategorie zuordnen oder ihre
 * Gesundheit festlegen – genau eins von beiden je Aufruf. Nie „Ausgeschlossen“ – ausgeschlossen wird
 * jede Position einzeln (PATCH /items/:id mit excluded).
 */
export interface ReviewAssign {
  itemIds: number[]
  categoryId?: number
  /** Gesundheit von Hand (Herkunft `user`); ändert nie die Kategorie */
  health?: Health
  /** Standard wie bei ItemPatch: ja, außer bei „Sonstiges“ (Kategorie); Gesundheit: ja */
  remember?: boolean
}

export interface ItemCreate {
  name: string
  priceCents: number
  categoryId?: number | null
}

/** Einkauf ohne Bon von Hand eintragen (`POST /receipts`, PLAN.md Abschnitt 27). */
export interface ManualReceiptCreate {
  /** null oder leer = nicht angegeben */
  merchant?: string | null
  /** YYYY-MM-DD, von 2000 bis übermorgen */
  date: string
  /** mindestens eine, höchstens 50 Positionen */
  items: ManualItemCreate[]
}

export interface ManualItemCreate {
  /** Was gekauft wurde; ohne Namen ist `categoryId` Pflicht und die Kategorie steht als Text (lernt und erbt nichts) */
  name?: string | null
  /** nie 0; negativ = Abzug */
  priceCents: number
  /** null = nicht gewählt: gemerkte Regel zum Namen, sonst offen (Prüfliste) */
  categoryId?: number | null
}

export interface ReceiptPatch {
  merchant?: string | null
  /**
   * Ein gesetztes Datum gilt als vom Nutzer (auch dasselbe = „Stimmt so“); null = wieder automatisch (nicht bei
   * einem Eintrag von Hand: 400).
   */
  date?: string | null
  /** Nicht bei einem Eintrag von Hand (400) – seine Summe ist die der Positionen. */
  printedTotalCents?: number | null
  /** Abgebuchter Euro-Betrag bei Fremdwährung: rechnet alle Zeilen anteilig um; null = Umrechnung zurücknehmen. */
  euroCents?: number | null
  /** „Kein Duplikat – mitzählen“: Der Bon wird nicht mehr als Duplikat markiert. */
  notDuplicate?: true
  /** Schalter „Ganzen Bon ausschließen“; false nimmt ihn zurück. Kategorien bleiben, wie sie sind. */
  excluded?: boolean
}

/** Beim Upload übersprungene Datei (genau diese Datei wurde schon hochgeladen). */
export interface UploadSkipped {
  /** Dateiname im Upload */
  name: string
  /** Foto mit derselben Datei */
  photoId: number
  /** Vorschau dieses Fotos (wie `Photo.previewUrl`) */
  previewUrl: string
  /** Bon dieses Fotos; null, solange es noch nicht gelesen ist oder beim Lesen scheiterte */
  receiptId: number | null
}

export interface UploadResponse {
  photoIds: number[]
  skipped: UploadSkipped[]
}

/**
 * Felder von `POST /uploads` neben den Dateien: je ein JSON-Array in der Reihenfolge von "photos".
 * Der Browser bereitet jedes Foto vor (gedreht, höchstens 2000 × 4000 px, JPEG; shared/photo.ts und
 * web/src/photo-prep.ts) und liest vorher aus der Originaldatei, was das neue JPEG nicht mehr hat.
 */
export interface UploadFields {
  hints: GroupHint[]
  /** `File.lastModified` der Datei vom Handy in ms – Ersatz für die Aufnahmezeit, wenn das Foto kein EXIF hat */
  lastModified: Array<number | null>
  /**
   * SHA-256 der Datei vom Handy (vor dem Drehen und Neu-Kodieren im Browser), 64 Hex-Zeichen (Pflicht; Duplikate
   * Stufe 1). Nicht der Hash des gespeicherten Originals: Das hat der Browser neu kodiert.
   */
  sha256: string[]
  /** Aufnahmezeit aus dem EXIF der Datei vom Handy, Format wie `Photo.takenAt`; null ohne EXIF */
  takenAt: Array<string | null>
}

// ---- Positionen-Seite und Detailseite einer Position ------------------------------------------

/**
 * Eine Zeile der Positionen-Seite: ein Artikel, dem seine Rabatte zugerechnet sind (auch der
 * anteilige Bon-Rabatt), oder ein Rabatt, der keinem Artikel zugeordnet ist (Bezug offen; zählt wie
 * in der Auswertung als unklassifiziert). Pfand und Leergut sind keine Zeilen, weil sie keine Ausgabe
 * sind; zugeordnetes Pfand steht als `depositCents` beim Artikel. Ohne Überlappungen.
 */
export interface ItemRow {
  id: number
  receiptId: number
  /** item = Artikel; discount = Rabatt ohne Artikel */
  kind: 'item' | 'discount'
  /** Kaufdatum laut Bon; fehlt es, der Tag des Uploads (dann dateFromUpload = true). */
  date: string
  dateFromUpload: boolean
  merchant: string | null
  name: string
  rawText: string
  /** Normalisierter Bon-Text (`rule_key`); fasst gleiche Produkte zusammen. */
  ruleKey: string
  quantity: number | null
  /** Preis laut Bon-Zeile */
  priceCents: number
  /** Zugerechnete Rabatte (0 oder negativ): eigene Rabattzeilen plus Anteil an Bon-Rabatten */
  discountCents: number
  /** priceCents + discountCents; zählt in allen Summen */
  paidCents: number
  /** Ein Rabatt hebt den ganzen Preis auf (Storno) – zählt nicht als Ersparnis. */
  cancelled: boolean
  /** Pfand, das zu diesem Artikel gehört (zählt nicht als Ausgabe) */
  depositCents: number
  categoryId: number | null
  readStatus: ReadStatus
  nameSource: NameSource | null
  /** Gesundheit; null = offen oder noch nicht eingestuft (Rabatte ohne Artikel immer null) */
  health: Health | null
  /** Vorschlag des Modells bei offener Gesundheit (das Modell war unsicher); sonst null */
  suggestedHealth: Health | null
  /** Sicherheit des Modells für Gesundheit bzw. Vorschlag; null bei Regel, Nutzer oder ohne Angabe */
  healthConfidence: number | null
  /** Vorschlag des Modells bei offener Kategorie (`categoryId` null); sonst null */
  suggestedCategoryId: number | null
  /** Sicherheit der Zuordnung bzw. des Vorschlags (Kategorie) */
  confidence: number | null
  /** Produktart, z. B. „H-Milch“; null = keine */
  productType: string | null
  /**
   * Zählt nicht im Haushaltsbuch (PLAN.md Abschnitt 14): item = Artikel in „Ausgeschlossen“;
   * receipt = der ganze Bon ist ausgeschlossen (Schalter oder alle Artikel ausgeschlossen).
   * null = zählt. Die Positionen-Seite zeigt Ausgeschlossenes nur mit dem Filter „Ausgeschlossen“.
   */
  excluded: Exclusion | null
}

/** Warum eine Position nicht im Haushaltsbuch zählt. */
export type Exclusion = 'item' | 'receipt'

export interface ItemsResponse {
  from: string
  to: string
  items: ItemRow[]
}

/** Rabatt- oder Pfandzeile, die einer Position zugerechnet ist (Detailseite „Auf dem Bon“). */
export interface AttachedLine {
  id: number
  kind: LineKind
  rawText: string
  /** Betrag der ganzen Zeile auf dem Bon */
  priceCents: number
  /** Teil, der dieser Position zugerechnet ist (bei Bon-Rabatten anteilig) */
  appliedCents: number
  /** item = gehört zu diesem Artikel; receipt = Rabatt auf den ganzen Einkauf */
  scope: 'item' | 'receipt'
}

/** Ein anderer Kauf mit demselben Bon-Text. */
export interface SameTextPurchase {
  id: number
  receiptId: number
  date: string
  dateFromUpload: boolean
  merchant: string | null
  name: string
  quantity: number | null
  paidCents: number
  categoryId: number | null
  excluded: Exclusion | null
  health: Health | null
  healthSource: HealthSource | null
}

export interface SameTextSummary {
  /** Käufe mit diesem Bon-Text insgesamt, diese Position eingeschlossen */
  count: number
  /** Preis pro Stück nach Rabatt, über alle Käufe */
  minUnitCents: number
  maxUnitCents: number
  /** an wie vielen Tagen gekauft */
  days: number
  /** die anderen Käufe nach Kategorie (null = unklassifiziert) */
  othersByCategory: Array<{ categoryId: number | null; count: number }>
  /** andere Käufe in „Ausgeschlossen“ – „merken“ stellt sie nie um */
  othersExcluded: number
  /** die anderen Käufe nach Gesundheit; `user` = von Hand eingestuft („merken“ stellt sie nie um) */
  othersByHealth: Array<{ health: Health | null; user: boolean; count: number }>
}

export interface ItemDetail extends ItemRow {
  note: string | null
  categorySource: CategorySource | null
  healthSource: HealthSource | null
  textStatus: TextStatus | null
  priceStatus: PriceStatus | null
  /** Zugerechnete Rabatte und Pfand in Bon-Reihenfolge */
  attached: AttachedLine[]
  receipt: { id: number; merchant: string | null; date: string | null; time: string | null }
  /** Foto, auf dem die Zeile steht */
  photo: Photo | null
  /** Gemerkte Regel für diesen Bon-Text; null = keine */
  ruleCategoryId: number | null
  /** Gemerkte Gesundheit für diesen Bon-Text; null = keine */
  ruleHealth: Health | null
  /** Andere Käufe mit demselben Bon-Text, neueste zuerst, höchstens 50 */
  sameText: SameTextPurchase[]
  sameTextSummary: SameTextSummary
  /** Zeilen desselben Bons in Bon-Reihenfolge (IDs wie in ItemRow) – zum Blättern ohne Herkunftsliste */
  receiptItemIds: number[]
}

// ---- API-Kosten (Tabelle ai_usage, server/usage.ts) --------------------------------------------
// Beträge in Millionstel US-$ (ganze Zahl): 13 100 = 0,0131 $. Aufgezeichnet werden nur echte
// Modellaufrufe der App, nie der Mock und nie die Bewertungsskripte.

/**
 * read = Lesen, reread = Nachlesen, classify = Einordnen mit dem Sprachmodell, decide = Einordnen mit der
 * Decisions API, locate = Zeilen auf dem Foto suchen (Markierung beim Prüfen)
 */
export type ApiCallKind = 'read' | 'reread' | 'classify' | 'decide' | 'locate'

/** Ein aufgezeichneter Modellaufruf. Tokens null = nicht gemeldet. */
export interface ApiCall {
  id: number
  /** Zeitpunkt des Aufrufs (ISO, UTC) */
  at: string
  kind: ApiCallKind
  model: string
  /** Foto, zu dem der Aufruf gehört; null = gehört zum ganzen Bon („Sonstiges neu prüfen“) */
  photoId: number | null
  /** alle Eingabe-Tokens, Cache eingeschlossen */
  inputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  /** alle Ausgabe-Tokens, Denk-Tokens eingeschlossen */
  outputTokens: number | null
  reasoningTokens: number | null
  /** Kosten zum Zeitpunkt des Aufrufs; null = Preis unbekannt (Modell ohne Preis oder keine Tokens gemeldet) */
  costMicroUsd: number | null
  /** Aufruf ist gescheitert (Kosten nur bekannt, wenn das Modell trotzdem Tokens gemeldet hat) */
  failed: boolean
}

/**
 * API-Kosten eines Bons. Lese-Kosten hängen am Foto und folgen ihm beim Anhängen, Trennen und
 * Zusammenführen; „Sonstiges neu prüfen“ hängt am Bon.
 */
export interface ReceiptApiCost {
  /** älteste zuerst */
  calls: ApiCall[]
  /** Summe der bekannten Kosten */
  totalMicroUsd: number
  readMicroUsd: number
  /** Nachlesen mit dem zweiten Modell */
  rereadMicroUsd: number
  /** Einordnen: Sprachmodell und Decisions */
  classifyMicroUsd: number
  /** Zeilen auf dem Foto suchen (nur Fotos mit einer Frage beim Prüfen) */
  locateMicroUsd: number
  /** Aufrufe ohne bekannten Preis (zählen in keiner Summe) */
  unknownCount: number
  /** Fotos des Bons, die ein Modell vor der Kostenerfassung gelesen hat (ohne Aufzeichnung) */
  unrecordedPhotos: number
}

/** API-Kosten für die Auswertung; der Zeitraum gilt für den Tag des Aufrufs (Ortszeit). */
export interface ApiCostSummary {
  from: string
  to: string
  /** Tag der ersten Aufzeichnung; null = noch keine */
  since: string | null
  /** alle bekannten Kosten seit Beginn der Erfassung, auch von gelöschten Bons und Fotos ohne Bon */
  totalMicroUsd: number
  periodMicroUsd: number
  periodCalls: number
  /** Bons mit Aufrufen im Zeitraum */
  periodReceipts: number
  /** Kosten, die einem Bon zugeordnet sind, geteilt durch periodReceipts; null = kein Bon */
  perReceiptMicroUsd: number | null
  /** Aufrufe ohne bekannten Preis im Zeitraum */
  periodUnknown: number
}

// ---- Prognosen (PLAN.md Abschnitt 16) -------------------------------------------------------------
// Gerechnet ohne Modell in shared/forecast.ts, aus den gezählten Positionen (dieselbe Zählregel wie die
// Auswertung): ohne Duplikate, ohne nicht umgerechnete Fremdwährung, ohne Ausgeschlossenes, Rabatte beim
// Artikel, Pfand nie. Die Gesundheit spielt keine Rolle. Kategorien als `categoryId` (null = unklassifiziert).

/**
 * Warum es (noch) keine Hochrechnung gibt: no_data = noch keine Bons; few_days = weniger als `minDays`
 * Tage seit dem ersten Bon; few_windows = zu wenige vergleichbare Zeiträume für den Rest des Monats.
 */
export type ProjectionReason = 'no_data' | 'few_days' | 'few_windows'

/** Ein Punkt des Fächers im Diagramm: kumulierte Ausgaben des Monats bis zu diesem Tag. */
export interface FanPoint {
  /** Tag im Monat */
  day: number
  /** 10. Perzentil, Median, 90. Perzentil */
  low: number
  mid: number
  high: number
}

export interface CategoryProjection {
  categoryId: number | null
  area: 'food' | 'other' | null
  spentCents: number
  /** erwarteter Rest bis Monatsende: Anteil am Median plus eingeplante Posten der Kategorie */
  restCents: number
  projectedCents: number
  /** ganzer Vormonat (0 = nichts oder Vormonat nicht ganz erfasst) */
  previousCents: number
}

/** Ein wiederkehrender Posten (Tanken, Tabak, ab 40 €), der im Rest des Monats eingeplant ist. */
export interface PlannedExpense {
  /** Schlüssel des Produkts (`RestockItem.key`) */
  key: string
  name: string
  categoryId: number | null
  date: string
  cents: number
}

export interface PreviousMonthCurve {
  /** YYYY-MM */
  month: string
  days: number
  /** kumuliert, Index 0 = Tag 1 */
  cumulative: number[]
  /** bis zum gleichen Tag (bei kürzerem Vormonat bis zu seinem letzten Tag) */
  sameDayCents: number
  totalCents: number
  /** erfasst seit Monatsanfang; sonst „(ab Erfassung)“ und kein Vergleich je Kategorie */
  complete: boolean
}

/** Hochrechnung des laufenden Monats. */
export interface MonthProjection {
  /** ok; little = mit Kennzeichen „wenig Daten“ (unter `fullDays` Tagen); none = keine Hochrechnung */
  status: 'ok' | 'little' | 'none'
  reason: ProjectionReason | null
  /** bei „none“: erster Tag, an dem es mit den heutigen Daten eine Hochrechnung gäbe (null = nicht mehr in diesem Monat) */
  availableFrom: string | null
  /** Schwellen: ab so vielen Tagen seit dem ersten Bon eine Hochrechnung, ab `fullDays` ohne „wenig Daten“ */
  minDays: number
  fullDays: number
  /** YYYY-MM */
  month: string
  daysInMonth: number
  /** heutiger Tag im Monat */
  day: number
  daysLeft: number
  /** erster Tag mit einem Bon überhaupt; null = keine Bons */
  dataFrom: string | null
  /** letzter Tag mit einem Bon bis heute (Hinweis bei Upload-Verzug) */
  lastDataDay: string | null
  /** Vergleichszeitraum (höchstens ein halbes Jahr, nie vor dem ersten Bon) */
  basisFrom: string | null
  basisDays: number
  /** Zahl der vergleichbaren Zeiträume */
  windows: number
  spentCents: number
  projectedCents: number
  lowCents: number
  highCents: number
  /** kumuliert, Index 0 = Tag 1, Länge = day */
  cumulative: number[]
  /** von morgen bis Monatsende */
  fan: FanPoint[]
  previous: PreviousMonthCurve | null
  /** je Kategorie, größte Hochrechnung zuerst (leer bei „none“) */
  byCategory: CategoryProjection[]
  /** eingeplante wiederkehrende Posten bis Monatsende (stecken in Hochrechnung und Spanne) */
  planned: PlannedExpense[]
}

/**
 * Zustand der Nachkaufprognose: due = bald fällig (in höchstens 7 Tagen oder im Zeitfenster);
 * overdue = Zeitfenster vorbei („überfällig?“ – vielleicht ohne Bon gekauft); later = noch versorgt;
 * irregular = kein Rhythmus; few = weniger als drei Kauftage; dormant = lange nicht gekauft (ausgeblendet).
 */
export type RestockState = 'due' | 'overdue' | 'later' | 'irregular' | 'few' | 'dormant'

/** Ein Kauftag eines Produkts (mehrere Zeilen und Bons am selben Tag zählen zusammen). */
export interface Purchase {
  date: string
  units: number
  paidCents: number
  merchants: string[]
  names: string[]
  /** Tage seit dem vorigen Kauftag; null beim ersten */
  gapDays: number | null
  /** Lücke: Abstand über 2,5 × Median und mehr als eine Woche länger; zählt nicht für den Verbrauch */
  gapOutlier: boolean
}

/** Ein Produkt der Nachkaufprognose: gleiche Produktart, ohne Produktart gleicher Bon-Text (`rule_key`). */
export interface RestockItem {
  /** „pt:<produktart>“ oder „rk:<rule_key>“ */
  key: string
  /** zusammengefasst über die Produktart (sonst nur gleicher Bon-Text) */
  byProductType: boolean
  name: string
  /** häufigste Kategorie */
  categoryId: number | null
  /** zusammengefasste Bon-Texte */
  ruleKeys: string[]
  /** die letzten neun Kauftage, älteste zuerst */
  purchases: Purchase[]
  /** alle Kauftage */
  purchaseCount: number
  state: RestockState
  /** große wiederkehrende Ausgabe (Tanken, Tabak, ab 40 € je Kauf): nie auf der Einkaufsliste */
  recurring: boolean
  medianGapDays: number | null
  /** Tage je gekauftem Stück */
  daysPerUnit: number | null
  /** robuste relative Streuung der Abweichungen (1,4826 · MAD ÷ Median-Abstand) */
  spread: number | null
  /** übliche Abstände (25.–75. Perzentil) */
  gapRange: [number, number] | null
  lastDate: string
  /** Reichweite des Vorrats nach dem letzten Kauf in Tagen */
  expectedGapDays: number | null
  nextDate: string | null
  nextFrom: string | null
  nextTo: string | null
  /** Tage bis zum erwarteten Kauf (negativ = vorbei) */
  daysUntil: number | null
  typicalUnits: number
  /** Median-Stückpreis der letzten sechs Kauftage (nach Rabatt, ohne Pfand) */
  unitCents: number
  typicalCents: number
  /** häufigster Händler der letzten sechs Kauftage */
  merchant: string | null
  /** günstigster Händler der letzten 90 Tage, wenn es mehrere gibt */
  cheapest: { merchant: string; unitCents: number } | null
  /** jüngste Position (Detailseite) */
  latestItemId: number
}

/** Nächster Wocheneinkauf (Tag mit mindestens 40 % der üblichen Lebensmittel-Woche). */
export interface TripForecast {
  date: string
  /** häufigster Wochentag (0 = Sonntag), wenn mindestens die Hälfte der Einkäufe daran lag */
  weekday: number | null
  medianGapDays: number
  /** Ausgaben an einem Einkaufstag (alle Kategorien): 25.–75. Perzentil */
  lowCents: number
  highCents: number
  merchants: string[]
  lastDate: string
}

export interface ForecastResponse {
  today: string
  month: MonthProjection
  /** Nachkaufprognose ohne wiederkehrende Ausgaben; Zustand, dann Termin */
  restock: RestockItem[]
  /** Vorschlag für die Einkaufsliste (Schlüssel aus `restock`) */
  shopping: string[]
  /** Tanken, Tabak, ab 40 € je Kauf: mindestens zwei Kauftage, nicht ruhend */
  recurring: RestockItem[]
  /** null = weniger als `minTrips` Wocheneinkäufe */
  trip: TripForecast | null
  /** Wocheneinkäufe im letzten halben Jahr und die Schwelle dafür (Lebensmittel an einem Tag) */
  tripDays: number
  minTrips: number
  tripThresholdCents: number
  /** Datengrundlage (letzte 365 Tage): gezählte Artikel, davon ohne Produktart */
  items: number
  itemsWithoutProductType: number
}

// ---- Druckausgabe eines Monats (PLAN.md Abschnitt 18) -----------------------------------------------
// Gerechnet nach der zentralen Zählregel (server/report.ts → counting.ts): Die Summe der Bons im
// Haushaltsbuch, die Summe der Positionen und `stats.totalCents` sind derselbe Betrag.

/** Ein Bon der Druckausgabe, auch wenn er nicht zählt (doppelt, nicht in Euro, ganz ausgeschlossen). */
export interface ReportReceipt {
  id: number
  merchant: string | null
  /** Tag, an dem der Bon zählt: Kaufdatum, ohne Datum der Tag des Uploads */
  date: string
  /** Datum nicht vom Bon, sondern aus Foto, Datei oder Upload geschätzt („Datum geschätzt“) */
  dateEstimated: boolean
  /** Datum vom Bon, aber unsicher oder unplausibel („Datum?“) */
  dateUncertain: boolean
  /** Artikel (ohne Rabatt-, Pfand- und Leergutzeilen) */
  itemCount: number
  /** Bon-Summe: gedruckte Summe, sonst Summe der Zeilen; in der Belegwährung, solange nicht umgerechnet */
  totalCents: number
  /** Belegwährung, solange nicht in Euro umgerechnet (zählt dann nicht); sonst null */
  foreignCurrency: string | null
  /** (möglicherweise) doppelt – zählt nicht */
  duplicate: boolean
  /** ganz ausgeschlossen (Schalter am Bon oder alle Artikel ausgeschlossen) – zählt nicht */
  fullyExcluded: boolean
  /** die Zeilen ergeben nicht die gedruckte Summe */
  sumMismatch: boolean
  /** zählt im Haushaltsbuch: nicht doppelt, in Euro, nicht ganz ausgeschlossen */
  counted: boolean
  /** im Haushaltsbuch: Artikel nach Rabatten, ohne Pfand und ohne Ausgeschlossenes (0, wenn der Bon nicht zählt) */
  bookCents: number
  /** Pfand minus Leergut der zählenden Zeilen; keine Ausgabe (0, wenn der Bon nicht zählt) */
  depositCents: number
  /**
   * Ausgeschlossen wie in `StatsResponse.excludedCents` (ohne Pfand); beim ganz ausgeschlossenen Bon
   * alles. 0 bei doppelten und nicht umgerechneten Bons.
   */
  excludedCents: number
}

export interface ReportResponse {
  /** YYYY-MM */
  month: string
  /** erster und letzter Tag des Monats */
  from: string
  to: string
  /** Stand: heute in der Zeitzone des Betriebs (liegt er im Monat, läuft der Monat noch) */
  today: string
  /** genau `GET /stats?from&to` – Übersicht, Kategorien, Gesundheit, Vormonat */
  stats: StatsResponse
  /** alle Bons des Monats, älteste zuerst; Summe von `bookCents` = `stats.totalCents` */
  receipts: ReportReceipt[]
  /** Positionen, die zählen (wie `GET /items` ohne Ausgeschlossenes); Summe von `paidCents` = `stats.totalCents` */
  items: ItemRow[]
}

/*
Endpunkte (alle unter /api, JSON falls nicht anders angegeben):

GET    /categories                     -> Category[]
POST   /uploads                        multipart: "photos" (mehrfach, im Browser vorbereitet: richtig herum
                                       gedrehtes JPEG, höchstens 12 MP – lange Seite 4032 px, kurze 3024 px –,
                                       ohne EXIF-Drehung), dazu je ein JSON-Array gleicher Länge (UploadFields):
                                       "sha256" der Datei vom Handy (Pflicht), optional "hints", "lastModified"
                                       und "takenAt" -> UploadResponse. Jede Datei wird unverändert als Original
                                       gespeichert, Modellfassung und Vorschau macht der Server sofort daraus
                                       (PLAN.md Abschnitt 24). Passt ein Foto nicht (oder fehlt sein Hash, oder
                                       lässt es sich nicht lesen): 400, der ganze Upload wird abgelehnt
                                       („Foto 3 (…) ist nicht vorbereitet (…)“). Höchstens 256 MB je Upload (413).
                                       Schon bekannte Handyfotos (gleicher SHA-256) werden übersprungen; photoIds
                                       in Upload-Reihenfolge. Sind alle Hinweise "auto" (Mediathek), wird nach
                                       Aufnahmezeit eingereiht ("takenAt", sonst lastModified, sonst Nummer im
                                       Dateinamen), sonst in der Reihenfolge des Uploads.
GET    /queue                          -> QueueResponse  (mit dem Fortschritt von „Gesundheit nachtragen“, den
                                       Verbindungen langer Bons aus diesen Uploads und wie viele Fotos
                                       gerade gleichzeitig in Arbeit sind)
GET    /receipts/:id/merge-candidates  -> MergeCandidate[]  (Dialog „Mit anderem Bon zusammensetzen“, passende zuerst)
POST   /photos/:id/retry               -> { ok: true }
DELETE /photos/:id                     -> { ok: true }   (nur Fotos ohne Bon, z. B. Fehler)
GET    /photos/:id/image               -> image/jpeg  Modellfassung (höchstens 2000 × 4000 px, was das Modell bekommt)
GET    /photos/:id/preview             -> image/jpeg  Vorschau (deckt 320 × 420 px ab; fehlt sie bei älteren Fotos,
                                       entsteht sie jetzt aus der Modellfassung)
GET    /photos/:id/original            -> image/jpeg  Original, wie der Browser es geschickt hat (404 bei Fotos von
                                       vor dem 02.12.2026, die keins haben)
GET    /receipts?from&to               -> ReceiptSummary[]  (neueste zuerst)
POST   /receipts       ManualReceiptCreate -> ReceiptDetail  (Einkauf ohne Bon von Hand: Bon ohne Fotos mit origin
                                       manual, ohne Modellaufruf; gewählte Kategorie zu einem Namen wird gemerkt
                                       wie beim Einordnen; ist der Einkauf schon als Bon da, kommt er als
                                       mögliches Duplikat zurück; 400 mit Satz bei Datum, fehlendem Betrag oder
                                       Position ohne Namen und ohne Kategorie)
GET    /merchants                      -> string[]  (bekannte Händlernamen als Vorschläge, häufigste zuerst)
GET    /receipts/:id                   -> ReceiptDetail  (mit excludedLines und composition: Fotos von oben nach
                                       unten, je Nahtstelle die Zeilenpaare und die Herkunft auto/user)
PATCH  /receipts/:id   ReceiptPatch    -> ReceiptDetail  (excluded = Schalter „Ganzen Bon ausschließen“; date nur von
                                       2000 bis übermorgen, sonst 400 mit Satz, `receiptDateProblem`)
DELETE /receipts/:id                   -> { ok: true }
POST   /receipts/:id/discounts-included  „Rabatte sind schon abgezogen“: erhöht den Preis jedes Artikels um seinen
                                       Rabatt, wenn `discountsIncluded` gilt (sonst 400) -> ReceiptDetail
POST   /receipts/:id/split  { photoId }  Foto und alle folgenden werden ein eigener Bon; die Nahtstelle wird als
                                       abgelehnt gemerkt und nie wieder verbunden -> { receiptId }
GET    /receipts/:id/merge-preview?with=ID[&upper=ID]  -> MergePreview  (erkannte oder mit upper vorgegebene
                                       Reihenfolge, passende Zeilen, Summe danach; ändert nichts)
POST   /receipts/:id/merge  { intoReceiptId, upperReceiptId? }  führt beide Bons zusammen; welcher Teil oben ist,
                                       entscheidet der Server wie in merge-preview, außer upperReceiptId gibt die
                                       gezeigte Reihenfolge vor; es bleibt intoReceiptId -> { receiptId }
GET    /links?status=suggested[&batch=] -> PartLink[]  (Verbindungen zwischen Teilen langer Bons; status = auto,
                                       suggested, confirmed, rejected oder mehrere mit Komma, Standard suggested;
                                       batch = nur mit einem Foto dieses Uploads; Vorschläge nur, solange beide
                                       Fotos noch an der Schnittkante ihres Bons stehen)
POST   /links/:id/confirm              Vorschlag annehmen: setzt beide Bons richtig herum zusammen (es bleibt der
                                       ältere Bon) -> { receiptId }  (400, wenn nicht mehr aktuell)
POST   /links/:id/reject               „Zwei Einkäufe“: wird nie wieder vorgeschlagen -> { ok: true }
POST   /links/:id/reopen               „Rückgängig“ nach Bestätigen oder Ablehnen: wieder ein offener Vorschlag
                                       (ein bestätigter Bon wird dazu an der Nahtstelle getrennt) -> { ok: true }
                                       (400 bei automatischen Verbindungen – dafür „Trennen“ im Bon)
POST   /receipts/:id/items  ItemCreate -> Item
PATCH  /items/:id      ItemPatch       -> Item  (excluded = Ausschließen / Wieder einbeziehen; „Ausgeschlossen“
                                       wird nie gemerkt, remember/applyToSameText dazu -> 400; health = Gesundheit
                                       von Hand, mit remember (Standard) auch für gleiche Bon-Texte)
DELETE /items/:id                      -> { ok: true }
GET    /review                         -> ReviewResponse  (Artikel mit offener Kategorie oder unsicherer Gesundheit
                                       gruppiert nach Bon-Text, Rabattfragen, Vorschläge zum Zusammensetzen,
                                       Bons mit Duplikat, Fremdwährung oder Datumsproblem; ohne die gerade
                                       eingeordneten, ohne Positionen doppelter und ganz ausgeschlossener Bons;
                                       Pfand und Leergut nie; je Position Foto und Zeilennummer, je Bon die Fotos
                                       für den geschätzten Ausschnitt)
POST   /review/assign  ReviewAssign    -> { ok: true }  (Kategorie oder Gesundheit für mehrere Positionen; nie
                                       „Ausgeschlossen“ -> 400)
POST   /review/recheck-other           Sonstiges-Positionen (nicht vom Nutzer bestätigt) mit neuem Vorschlag
                                       zurück in die Prüfliste -> { count: number }
GET    /stats?from&to                  -> StatsResponse  (mit Vormonatsvergleich `previous` und Gesundheit `health`; für
                                          die Startseite jeder Monat des Zeitraums, mindestens sechs, dazu Schnitt je
                                          Monat, Händler und Vorjahr; 400 über 100 Jahre)
GET    /months                         -> MonthTotal[]  (alle Monate mit gültigen Bons, älteste zuerst, Ausgaben
                                       wie /stats; für das Zeitraum-Panel und „Alles“)
GET    /health?from&to                 -> HealthResponse  (Seite „Gesundheit“; Standard: laufender Monat)
POST   /health/fill                    Gesundheit und Produktart für vorhandene Bons nachtragen: startet den Auftrag
                                       im Hintergrund und antwortet sofort (läuft schon einer, kein zweiter);
                                       ein Modellaufruf je Bon, höchstens drei zugleich, Kategorien bleiben;
                                       Unsicheres bleibt offen mit Vorschlag -> HealthFillStatus
                                       (400, wenn nichts fehlt)
GET    /health/fill                    -> HealthFillStatus  (Zustand je Bon und Fortschritt; nach dem Ende noch
                                       30 Minuten abrufbar, nach einem Neustart null)
GET    /health/trend?from&to           -> HealthTrendResponse  (Trend-Graph der Übersicht: Wochen, wenn der
                                       Zeitraum höchstens einen Monat lang ist oder es weniger als drei Monate
                                       Bewertungen gibt, sonst Monate; je 12 bis zum Ende, höchstens heute;
                                       offene Gesundheit zählt wie bei /health nicht mit)
GET    /items?from&to                  -> ItemsResponse  (Artikel des Zeitraums mit zugerechneten Rabatten,
                                       dazu Rabatte ohne Artikel; ohne Überlappungen, Pfand und Leergut;
                                       Ausgeschlossenes mit `excluded` gekennzeichnet)
GET    /items/:id                      -> ItemDetail
                                       (PATCH /items/:id mit applyToSameText stellt auch frühere Käufe um)
GET    /receipts/:id/api-cost          -> ReceiptApiCost  (Modellaufrufe des Bons mit Tokens und Kosten)
GET    /api-cost?from&to               -> ApiCostSummary  (Zeitraum nach Tag des Aufrufs, Standard: laufender Monat)
GET    /forecast?today                 -> ForecastResponse  (Prognosen ohne Modell aus den gezählten Positionen der
                                       letzten 365 Tage; Standard: heute in TZ)
GET    /report?month                   -> ReportResponse  (Druckausgabe eines Monats JJJJ-MM: Zahlen wie /stats, alle
                                       Bons des Monats mit Betrag im Haushaltsbuch, zählende Positionen; Standard:
                                       laufender Monat; 400 bei ungültigem Monat)

Fehler: HTTP 4xx/5xx mit { error: string } (deutscher Text, direkt anzeigbar).
*/
