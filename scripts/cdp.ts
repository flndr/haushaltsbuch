// Kleiner Treiber für headless Chromium über das DevTools-Protokoll (nur für scripts/landing-screens.ts): ein
// WebSocket, keine Abhängigkeit. Jede Seite läuft in einem eigenen Browser-Kontext (eigener Speicher, eigene Cookies).
export type Json = Record<string, any>

export class Browser {
  private ws!: WebSocket
  private id = 0
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; method: string }>()
  listeners: Array<(m: Json) => void> = []

  static async connect(port: number): Promise<Browser> {
    const b = new Browser()
    const info = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as Json
    b.ws = new WebSocket(info.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      b.ws.onopen = resolve
      b.ws.onerror = reject
    })
    b.ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data)) as Json
      const p = m.id ? b.pending.get(m.id) : undefined
      if (p) {
        b.pending.delete(m.id)
        if (m.error) p.reject(new Error(`${p.method}: ${JSON.stringify(m.error)}`))
        else p.resolve(m.result)
      } else for (const l of b.listeners) l(m)
    }
    return b
  }

  send(method: string, params: Json = {}, sessionId?: string): Promise<any> {
    const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params, sessionId }))
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method })
      setTimeout(() => {
        if (!this.pending.has(id)) return
        this.pending.delete(id)
        reject(new Error(`Zeitüberschreitung: ${method}`))
      }, 30_000)
    })
  }

  close(): void {
    this.ws.close()
  }

  /** Neue Seite in einem eigenen Kontext mit Bildschirmgröße, Darstellung, Zeitzone, Sprache und festem „heute“. */
  async page(opts: { width: number; height: number; scale: number; mobile: boolean; dark: boolean; now: number; init?: string }): Promise<Page> {
    const { browserContextId } = await this.send('Target.createBrowserContext')
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId })
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true })
    const page = new Page(this, sessionId, targetId, browserContextId)
    await page.send('Page.enable')
    await page.send('Runtime.enable')
    await page.send('Log.enable')
    await page.send('Emulation.setDeviceMetricsOverride', { width: opts.width, height: opts.height, deviceScaleFactor: opts.scale, mobile: opts.mobile })
    if (opts.mobile) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    await page.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: opts.dark ? 'dark' : 'light' },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ],
    })
    await page.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Berlin' })
    await page.send('Emulation.setLocaleOverride', { locale: 'de-DE' })
    // Die Uhr der Seite läuft ab `now` (Stichtag der Vorführdaten): Standard-Zeitraum, „läuft“, Jahr in Daten
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        const Real = Date
        const offset = ${opts.now} - Real.now()
        class DemoDate extends Real {
          constructor(...args) { if (args.length === 0) super(Real.now() + offset); else super(...args) }
          static now() { return Real.now() + offset }
        }
        globalThis.Date = DemoDate
      })();
      ${opts.init ?? ''}`,
    })
    return page
  }
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export class Page {
  /** Fehler aus Konsole, Skript und Netz seit dem letzten `takeErrors` */
  private errors: string[] = []
  private listener: (m: Json) => void

  constructor(
    private b: Browser,
    private sessionId: string,
    private targetId: string,
    private contextId: string,
  ) {
    this.listener = (m) => {
      if (m.sessionId !== this.sessionId) return
      if (m.method === 'Runtime.exceptionThrown') this.errors.push(`Ausnahme: ${m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text}`)
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        this.errors.push(`console.error: ${m.params.args.map((a: Json) => a.value ?? a.description ?? '').join(' ')}`)
      }
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') this.errors.push(`${m.params.entry.source}: ${m.params.entry.text} ${m.params.entry.url ?? ''}`)
    }
    b.listeners.push(this.listener)
  }

  send(method: string, params: Json = {}): Promise<any> {
    return this.b.send(method, params, this.sessionId)
  }

  takeErrors(): string[] {
    const out = this.errors
    this.errors = []
    return out
  }

  async eval<T = unknown>(expression: string): Promise<T> {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(`Im Browser: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
    return r.result.value as T
  }

  async goto(url: string): Promise<void> {
    const loaded = new Promise<void>((resolve) => {
      const l = (m: Json) => {
        if (m.sessionId === this.sessionId && m.method === 'Page.loadEventFired') {
          this.b.listeners = this.b.listeners.filter((x) => x !== l)
          resolve()
        }
      }
      this.b.listeners.push(l)
    })
    await this.send('Page.navigate', { url })
    await loaded
  }

  /** Wartet, bis `expr` im Browser wahr ist. */
  async waitFor(expr: string, what: string, ms = 15_000): Promise<void> {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      if (await this.eval<boolean>(`!!(${expr})`)) return
      await Bun.sleep(100)
    }
    throw new Error(`Nicht erschienen: ${what}`)
  }

  /** Schriften und alle Bilder im sichtbaren Bereich geladen, nichts lädt mehr, Animationen fertig, dazu etwas Ruhe. */
  async settle(ms = 400): Promise<void> {
    await this.eval(`(async () => {
      await document.fonts.ready
      for (let i = 0; i < 100; i++) {
        const visible = [...document.images].filter((im) => { const r = im.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0 })
        if (visible.every((im) => im.complete) && !document.querySelector('.loading, .ht-loading')) break
        await new Promise((r) => setTimeout(r, 100))
      }
      // Hereingleiten von Panels und andere endliche Animationen abwarten (drehende Bögen laufen endlos)
      const finite = document.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity)
      await Promise.race([Promise.all(finite.map((a) => a.finished.catch(() => null))), new Promise((r) => setTimeout(r, 3000))])
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    })()`)
    await Bun.sleep(ms)
  }

  async rect(selector: string): Promise<Rect | null> {
    return this.eval<Rect | null>(
      `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()`,
    )
  }

  /** Klick (Maus) bzw. Tippen (Touch) mitten auf das Element. */
  async click(selector: string, touch = false): Promise<void> {
    const r = await this.rect(selector)
    if (!r) throw new Error(`Kein Element: ${selector}`)
    const x = r.x + r.width / 2
    const y = r.y + r.height / 2
    if (touch) {
      await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] })
      await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      return
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
  }

  /** Dateien in ein `<input type=file>` legen (wie Auswählen in der Mediathek). */
  async setFiles(selector: string, files: string[]): Promise<void> {
    const { root } = await this.send('DOM.getDocument', { depth: 0 })
    const { nodeId } = await this.send('DOM.querySelector', { nodeId: root.nodeId, selector })
    if (!nodeId) throw new Error(`Kein Element: ${selector}`)
    await this.send('DOM.setFileInputFiles', { nodeId, files })
  }

  /** Bildschirmfoto des sichtbaren Bereichs als PNG. */
  async screenshot(): Promise<Buffer> {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    return Buffer.from(data, 'base64')
  }

  async close(): Promise<void> {
    this.b.listeners = this.b.listeners.filter((x) => x !== this.listener)
    await this.b.send('Target.closeTarget', { targetId: this.targetId })
    await this.b.send('Target.disposeBrowserContext', { browserContextId: this.contextId })
  }
}
