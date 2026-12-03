// Rechnen des Fotobetrachters: Einpassen, Ränder, Zoom zum Punkt, Mausführung, Zwei-Finger-Zoom.
import { describe, expect, it } from 'bun:test'
import {
  approach,
  clampAxis,
  clampView,
  contentSize,
  settleView,
  fitScale,
  fitView,
  FOLLOW_EDGE,
  followPointer,
  frameOf,
  imagePointAt,
  isZoomed,
  MAX_ZOOM,
  panBy,
  pinchView,
  sameView,
  stepZoom,
  swipeOf,
  toggleZoom,
  wheelZoom,
  zoomAt,
  zoomPercent,
  type Frame,
  type Point,
  type View,
} from './zoom.ts'

// Desktop-Bühne quer, Bon hochkant (wie vom Server verkleinert) bzw. Handy hochkant.
const DESK = frameOf({ w: 1440, h: 800 }, { w: 1000, h: 4000 })
const WIDE = frameOf({ w: 1000, h: 800 }, { w: 2000, h: 1000 })
const PHONE = frameOf({ w: 390, h: 700 }, { w: 1500, h: 2000 })

/** Liegt im Ausschnitt an keiner Seite leerer Grund frei (oder ist das kleinere Bild ganz zu sehen)? */
function inBounds(v: View, f: Frame) {
  const c = contentSize(f, v.zoom)
  for (const [off, stage, size] of [
    [v.x, f.stage.w, c.w],
    [v.y, f.stage.h, c.h],
  ] as const) {
    if (size <= stage) {
      expect(off).toBeGreaterThanOrEqual(-1e-9)
      expect(off + size).toBeLessThanOrEqual(stage + 1e-9)
    } else {
      expect(off).toBeLessThanOrEqual(1e-9)
      expect(off + size).toBeGreaterThanOrEqual(stage - 1e-9)
    }
  }
}

/** Mausbewegung in kleinen Schritten von `from` nach `to` (wie echte mousemove-Ereignisse). */
function moveMouse(v: View, from: Point, to: Point, f: Frame, steps = 40): View {
  let view = v
  let p = from
  for (let i = 1; i <= steps; i++) {
    const next = { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }
    view = followPointer(view, p, next, f)
    p = next
  }
  return view
}

/** Lage → Ausschnitt ohne Vorgeschichte (Randzone = Bildrand, dazwischen gleichmäßig), zum Vergleich. */
function linearFollow(zoom: number, p: Point, f: Frame): View {
  const c = contentSize(f, zoom)
  const axis = (q: number, stage: number, size: number) =>
    -(size - stage) * Math.min(1, Math.max(0, (q - stage * FOLLOW_EDGE) / (stage * (1 - 2 * FOLLOW_EDGE))))
  return clampView({ zoom, x: axis(p.x, f.stage.w, c.w), y: axis(p.y, f.stage.h, c.h) }, f)
}

describe('Einpassen', () => {
  it('passt einen hochkant Bon in die Höhe ein und stellt ihn mittig', () => {
    expect(fitScale(DESK.stage, DESK.image)).toBeCloseTo(0.2)
    const v = fitView(DESK)
    expect(v.zoom).toBe(1)
    expect(v.y).toBeCloseTo(0)
    expect(v.x).toBeCloseTo((1440 - 200) / 2)
  })

  it('lässt mit Abstand ringsum Platz', () => {
    const f = frameOf({ w: 1440, h: 800 }, { w: 1000, h: 4000 }, 16)
    expect(f.fit).toBeCloseTo(768 / 4000)
    expect(fitView(f).y).toBeCloseTo(16)
  })

  it('ein querformatiges Foto füllt die Breite', () => {
    expect(WIDE.fit).toBeCloseTo(0.5)
    const v = fitView(WIDE)
    expect(v.x).toBeCloseTo(0)
    expect(v.y).toBeCloseTo(150)
  })

  it('ohne Bildgröße kein Absturz', () => {
    expect(fitScale({ w: 100, h: 100 }, { w: 0, h: 0 })).toBe(1)
  })
})

describe('Begrenzung an den Bildrändern', () => {
  it('kleiner als die Bühne: bleibt ganz zu sehen', () => {
    expect(clampAxis(-500, 1000, 400)).toBe(0)
    expect(clampAxis(900, 1000, 400)).toBe(600)
    expect(clampAxis(120, 1000, 400)).toBe(120)
  })

  it('nach einer Geste: kleinere Richtung mittig, größere bleibt', () => {
    const v = settleView({ zoom: 2, x: 30, y: -500 }, DESK) // 400 × 1600 auf 1440 × 800
    expect(v.x).toBeCloseTo(520)
    expect(v.y).toBe(-500)
  })

  it('größer als die Bühne: kein leerer Grund links oder rechts', () => {
    expect(clampAxis(50, 1000, 3000)).toBe(0)
    expect(clampAxis(-5000, 1000, 3000)).toBe(-2000)
    expect(clampAxis(-700, 1000, 3000)).toBe(-700)
  })

  it('begrenzt den Zoom auf 1× bis 8×', () => {
    expect(clampView({ zoom: 0.3, x: 0, y: 0 }, DESK).zoom).toBe(1)
    expect(clampView({ zoom: 20, x: 0, y: 0 }, DESK).zoom).toBe(MAX_ZOOM)
  })

  it('Verschieben bleibt in den Grenzen', () => {
    const z = zoomAt(fitView(PHONE), 3, { x: 195, y: 350 }, PHONE)
    inBounds(panBy(z, { x: 5000, y: -5000 }, PHONE), PHONE)
    expect(panBy(z, { x: 5000, y: 0 }, PHONE).x).toBe(0)
  })
})

describe('Zoom zum Punkt', () => {
  it('der Bildpunkt unter dem Mauszeiger bleibt an seiner Stelle', () => {
    const start = fitView(DESK)
    const p = { x: 700, y: 230 }
    const before = imagePointAt(start, p, DESK)
    const z = zoomAt(start, 4, p, DESK)
    expect(z.zoom).toBe(4)
    const after = imagePointAt(z, p, DESK)
    // auch waagerecht, obwohl der Bon schmaler als die Bühne bleibt (800 von 1440 px)
    expect(after.x).toBeCloseTo(before.x, 6)
    expect(after.y).toBeCloseTo(before.y, 6)
    inBounds(z, DESK)
    // Querformat: in beiden Richtungen größer als die Bühne
    const q = { x: 620, y: 410 }
    const w = zoomAt(fitView(WIDE), 3, q, WIDE)
    expect(imagePointAt(w, q, WIDE).x).toBeCloseTo(imagePointAt(fitView(WIDE), q, WIDE).x, 6)
    expect(imagePointAt(w, q, WIDE).y).toBeCloseTo(imagePointAt(fitView(WIDE), q, WIDE).y, 6)
  })

  it('am Rand gibt die Begrenzung nach, statt leeren Grund zu zeigen', () => {
    const z = zoomAt(fitView(WIDE), 3, { x: 500, y: 10 }, WIDE)
    inBounds(z, WIDE)
    expect(z.y).toBe(0)
  })

  it('Herauszoomen bis 1× steht wieder eingepasst', () => {
    const z = zoomAt(fitView(DESK), 5, { x: 100, y: 700 }, DESK)
    const back = zoomAt(z, 1, { x: 1300, y: 50 }, DESK)
    expect(sameView(back, fitView(DESK))).toBe(true)
  })

  it('Doppelklick wechselt zwischen eingepasst und 2,5× an dieser Stelle', () => {
    const p = { x: 720, y: 600 }
    const fit = fitView(DESK)
    const z = toggleZoom(fit, p, DESK)
    expect(z.zoom).toBe(2.5)
    expect(imagePointAt(z, p, DESK).y).toBeCloseTo(imagePointAt(fit, p, DESK).y, 6)
    expect(sameView(toggleZoom(z, p, DESK), fit)).toBe(true)
  })
})

describe('Mausrad und Zoomschritte', () => {
  it('Rad nach vorn vergrößert, nach hinten verkleinert, stufenlos', () => {
    const z = wheelZoom(1, -100)
    expect(z).toBeGreaterThan(1.1)
    expect(z).toBeLessThan(1.3)
    expect(wheelZoom(z, 100)).toBeCloseTo(1, 6)
    expect(wheelZoom(2, 4)).toBeLessThan(2)
  })

  it('Zeilen-Modus (Firefox) wirkt wie Pixel', () => {
    expect(wheelZoom(1, -3, 1)).toBeCloseTo(wheelZoom(1, -48, 0), 6)
  })

  it('bleibt in 1× bis 8× und rastet bei eingepasst ein', () => {
    let z = 1
    for (let i = 0; i < 100; i++) z = wheelZoom(z, -120)
    expect(z).toBe(MAX_ZOOM)
    expect(wheelZoom(1.015, 1)).toBe(1)
    expect(wheelZoom(1, 500)).toBe(1)
  })

  it('Knöpfe und Tasten gehen in Schritten von 1,5×', () => {
    expect(stepZoom(1, 1)).toBe(1.5)
    expect(stepZoom(1.5, -1)).toBe(1)
    expect(stepZoom(7, 1)).toBe(MAX_ZOOM)
    expect(stepZoom(1, -1)).toBe(1)
  })

  it('Zoomstufe in Prozent der eingepassten Größe', () => {
    expect(zoomPercent(1)).toBe(100)
    expect(zoomPercent(2.5)).toBe(250)
    expect(zoomPercent(1.234)).toBe(123)
    expect(isZoomed({ zoom: 1.005, x: 0, y: 0 })).toBe(false)
    expect(isZoomed({ zoom: 1.5, x: 0, y: 0 })).toBe(true)
  })
})

describe('Mausführung: der Ausschnitt folgt der Maus', () => {
  // Querformat: bei 3× größer als die Bühne in beiden Richtungen
  const zoomed = zoomAt(fitView(WIDE), 3, { x: 500, y: 400 }, WIDE)
  const end = (v: View, f: Frame) => {
    const c = contentSize(f, v.zoom)
    return { x: f.stage.w - c.w, y: f.stage.h - c.h }
  }

  it('Maus am linken Rand zeigt den linken Bildrand, am rechten den rechten', () => {
    const left = moveMouse(zoomed, { x: 500, y: 400 }, { x: 0, y: 400 }, WIDE)
    expect(left.x).toBe(0)
    const right = moveMouse(left, { x: 0, y: 400 }, { x: 1000, y: 400 }, WIDE)
    expect(right.x).toBeCloseTo(end(right, WIDE).x, 6)
  })

  it('oben zeigt den oberen, unten den unteren Bildrand', () => {
    const top = moveMouse(zoomed, { x: 500, y: 400 }, { x: 500, y: 0 }, WIDE)
    expect(top.y).toBe(0)
    const bottom = moveMouse(top, { x: 500, y: 0 }, { x: 500, y: 800 }, WIDE)
    expect(bottom.y).toBeCloseTo(end(bottom, WIDE).y, 6)
  })

  it('schon in der Randzone ist der Rand erreicht', () => {
    const top = moveMouse(zoomed, { x: 500, y: 400 }, { x: 500, y: 800 * FOLLOW_EDGE }, WIDE)
    expect(top.y).toBeCloseTo(0, 6)
    const right = moveMouse(zoomed, { x: 500, y: 400 }, { x: 1000 * (1 - FOLLOW_EDGE), y: 400 }, WIDE)
    expect(right.x).toBeCloseTo(end(right, WIDE).x, 6)
  })

  it('in der Mitte gleichmäßig: gleiche Lage wie die feste Zuordnung Maus → Ausschnitt', () => {
    const start = linearFollow(3, { x: 500, y: 400 }, WIDE)
    for (const p of [
      { x: 200, y: 100 },
      { x: 800, y: 650 },
      { x: 130, y: 700 },
    ]) {
      const v = moveMouse(start, { x: 500, y: 400 }, p, WIDE)
      const ref = linearFollow(3, p, WIDE)
      expect(v.x).toBeCloseTo(ref.x, 6)
      expect(v.y).toBeCloseTo(ref.y, 6)
    }
  })

  it('nach Zoomen irgendwo erreicht die Maus am Rand immer den Bildrand', () => {
    for (const f of [DESK, WIDE, PHONE]) {
      for (const p of [
        { x: 30, y: 20 },
        { x: 200, y: 700 },
        { x: f.stage.w - 40, y: 90 },
        { x: f.stage.w / 2, y: f.stage.h - 10 },
      ]) {
        for (const z of [1.3, 2.5, 8]) {
          const v = zoomAt(fitView(f), z, p, f)
          const start = moveMouse(v, p, { x: 0, y: 0 }, f)
          const c = contentSize(f, z)
          inBounds(start, f)
          if (c.h > f.stage.h) expect(start.y).toBeCloseTo(0, 6)
          if (c.w > f.stage.w) expect(start.x).toBeCloseTo(0, 6)
          const stop = moveMouse(v, p, { x: f.stage.w, y: f.stage.h }, f)
          if (c.h > f.stage.h) expect(stop.y).toBeCloseTo(end(stop, f).y, 6)
          if (c.w > f.stage.w) expect(stop.x).toBeCloseTo(end(stop, f).x, 6)
        }
      }
    }
  })

  it('kein Sprung: kleine Bewegung, kleine Verschiebung', () => {
    const v = zoomAt(fitView(DESK), 8, { x: 200, y: 700 }, DESK)
    const w = followPointer(v, { x: 200, y: 700 }, { x: 203, y: 698 }, DESK)
    expect(Math.abs(w.x - v.x)).toBeLessThan(10)
    expect(Math.abs(w.y - v.y)).toBeLessThan(40)
  })

  it('Maus über der Leiste (außerhalb der Bühne) zeigt weiter den oberen Rand', () => {
    const top = moveMouse(zoomed, { x: 500, y: 400 }, { x: 500, y: -30 }, WIDE)
    expect(top.y).toBe(0)
    expect(followPointer(top, { x: 500, y: -30 }, { x: 500, y: -40 }, WIDE).y).toBe(0)
  })

  it('eingepasst bewegt die Maus nichts', () => {
    const fit = fitView(DESK)
    expect(followPointer(fit, { x: 700, y: 400 }, { x: 1000, y: 200 }, DESK)).toEqual(fit)
  })

  it('Richtung, in der das Bild ganz zu sehen ist, bleibt stehen', () => {
    const v = zoomAt(fitView(DESK), 3, { x: 650, y: 400 }, DESK) // 600 px breit auf 1440
    const moved = followPointer(v, { x: 650, y: 400 }, { x: 300, y: 400 }, DESK)
    expect(moved.x).toBeCloseTo(v.x)
    expect(moved.y).toBeCloseTo(v.y)
  })
})

describe('Zwei-Finger-Zoom', () => {
  it('Finger auseinander vergrößert um das Verhältnis der Abstände', () => {
    const start = fitView(PHONE)
    const mid = { x: 195, y: 350 }
    const v = pinchView(start, mid, 100, mid, 300, PHONE)
    expect(v.zoom).toBeCloseTo(3)
    const u0 = imagePointAt(start, mid, PHONE)
    const u1 = imagePointAt(v, mid, PHONE)
    expect(u1.x).toBeCloseTo(u0.x, 6)
    expect(u1.y).toBeCloseTo(u0.y, 6)
  })

  it('der Bildpunkt folgt der wandernden Fingermitte', () => {
    const start = zoomAt(fitView(PHONE), 3, { x: 195, y: 350 }, PHONE)
    const v = pinchView(start, { x: 195, y: 350 }, 200, { x: 165, y: 330 }, 200, PHONE)
    expect(v.zoom).toBeCloseTo(3)
    expect(v.x).toBeCloseTo(start.x - 30)
    expect(v.y).toBeCloseTo(start.y - 20)
  })

  it('zusammenkneifen geht nicht unter eingepasst', () => {
    const v = pinchView(fitView(PHONE), { x: 195, y: 350 }, 300, { x: 195, y: 350 }, 50, PHONE)
    expect(sameView(v, fitView(PHONE))).toBe(true)
  })
})

describe('Wischen am Handy', () => {
  it('nach links blättert weiter, nach rechts zurück', () => {
    expect(swipeOf({ x: -120, y: 10 }, 400)).toBe('next')
    expect(swipeOf({ x: 120, y: -15 }, 400)).toBe('prev')
  })

  it('nach unten schließt, nach oben nicht', () => {
    expect(swipeOf({ x: 10, y: 160 }, 500)).toBe('close')
    expect(swipeOf({ x: 10, y: -160 }, 500)).toBe(null)
  })

  it('kurz und schnell zählt, kurz und langsam nicht', () => {
    expect(swipeOf({ x: -40, y: 0 }, 150)).toBe('next')
    expect(swipeOf({ x: -40, y: 0 }, 800)).toBe(null)
  })

  it('schräg und kurz ist kein Wischen', () => {
    expect(swipeOf({ x: 60, y: 55 }, 500)).toBe(null)
    expect(swipeOf({ x: 3, y: 4 }, 100)).toBe(null)
  })
})

describe('Sanftes Nachziehen', () => {
  it('nähert sich dem Ziel und kommt an', () => {
    const from = { zoom: 1, x: 0, y: 0 }
    const to = { zoom: 3, x: -600, y: -300 }
    let v = from
    const half = approach(from, to, 16)
    expect(half.x).toBeLessThan(0)
    expect(half.x).toBeGreaterThan(-600)
    for (let i = 0; i < 200 && v !== to; i++) v = approach(v, to, 16)
    expect(v).toBe(to)
  })

  it('ohne Nachziehen (tau 0) sofort am Ziel', () => {
    const to = { zoom: 2, x: -10, y: -20 }
    expect(approach({ zoom: 1, x: 0, y: 0 }, to, 16, 0)).toBe(to)
  })

  it('unterwegs bleibt der Punkt eines Zooms zum Punkt an seiner Stelle', () => {
    const p = { x: 700, y: 230 }
    const from = fitView(DESK)
    const to = zoomAt(from, 4, p, DESK)
    const u = imagePointAt(from, p, DESK)
    const mid = approach(from, to, 40)
    const um = imagePointAt(mid, p, DESK)
    expect(um.y).toBeCloseTo(u.y, 6)
  })
})
