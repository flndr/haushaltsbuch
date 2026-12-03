// Nur für Tests: eine nachgestellte OpenAI-API (Responses und Decisions) auf 127.0.0.1. So läuft ein
// Test den echten Weg durch das AI SDK – mit festen Antworten und erfundenen Tokenzahlen, ohne
// echten Modellaufruf und ohne Kosten. Benutzt von worker.test.ts.

export interface FakeRequest {
  /** z. B. "/v1/responses" oder "/v1/decisions" */
  path: string
  /** JSON der Anfrage, so wie das SDK sie schickt */
  body: any
}

export interface FakeReply {
  status?: number
  /** z. B. retry-after bei 429 */
  headers?: Record<string, string>
  json: unknown
}

export interface FakeOpenAI {
  /** für AI_BASE_URL, z. B. http://127.0.0.1:41234/v1 */
  baseUrl: string
  requests: FakeRequest[]
  stop(): void
}

export function startFakeOpenAI(handler: (req: FakeRequest) => FakeReply): FakeOpenAI {
  const requests: FakeRequest[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname
      const body = await req.json().catch(() => null)
      const request = { path, body }
      requests.push(request)
      const reply = handler(request)
      return Response.json(reply.json, { status: reply.status ?? 200, headers: reply.headers })
    },
  })
  return { baseUrl: `http://127.0.0.1:${server.port}/v1`, requests, stop: () => void server.stop(true) }
}

export interface FakeTokens {
  input: number
  cached?: number
  cacheWrite?: number
  output: number
  reasoning?: number
}

function usage(t: FakeTokens) {
  return {
    input_tokens: t.input,
    input_tokens_details: { cached_tokens: t.cached ?? 0, cache_write_tokens: t.cacheWrite ?? 0 },
    output_tokens: t.output,
    output_tokens_details: { reasoning_tokens: t.reasoning ?? 0 },
    total_tokens: t.input + t.output,
  }
}

/** Antwort der Responses API mit strukturierter Ausgabe (JSON als Text). */
export function responsesReply(model: string, output: unknown, tokens: FakeTokens): FakeReply {
  return {
    json: {
      id: `resp_${crypto.randomUUID()}`,
      created_at: Math.floor(Date.now() / 1000),
      model,
      output: [
        {
          type: 'message',
          role: 'assistant',
          id: `msg_${crypto.randomUUID()}`,
          content: [{ type: 'output_text', text: JSON.stringify(output), annotations: [] }],
        },
      ],
      incomplete_details: null,
      usage: usage(tokens),
    },
  }
}

/** Antwort der Decisions API: je Frage die gewählte Option, alle anderen mit je 0,01. */
export function decisionsReply(
  model: string,
  questions: Array<{ name: string; instructions: string; choices: Array<{ value: string }> }>,
  pick: (instructions: string, choices: string[]) => string,
  tokens: FakeTokens,
): FakeReply {
  return {
    json: {
      model,
      usage: usage(tokens),
      answers: questions.map((q) => {
        const values = q.choices.map((c) => c.value)
        const choice = pick(q.instructions, values)
        const chosen = Math.round((1 - 0.01 * (values.length - 1)) * 100) / 100
        return {
          type: 'choice',
          name: q.name,
          choice,
          probabilities: values.map((value) => ({ value, probability: value === choice ? chosen : 0.01 })),
        }
      }),
    },
  }
}
