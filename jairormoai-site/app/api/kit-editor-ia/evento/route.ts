import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

// Registro anónimo de origen (UTM) de la landing /kit-editor-ia.
// Solo guarda: tipo de evento, página, utm_source/medium/campaign y fecha. Nada de IP, user agent ni cookies.

const EVENTS = new Set(['visit', 'buy_click'])
const PAGES = new Set(['/kit-editor-ia'])

// Mismo criterio que el client_reference_id de la landing: solo letras, números, _ y -
function clean(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60) : ''
}

export async function POST(request: Request) {
  // Solo desde nuestro propio sitio (frena el spam más obvio; no es seguridad fuerte)
  const origin = request.headers.get('origin')
  const host = request.headers.get('host')
  if (origin && host) {
    try {
      if (new URL(origin).host !== host) return new NextResponse(null, { status: 403 })
    } catch {
      return new NextResponse(null, { status: 403 })
    }
  }

  let body: Record<string, unknown>
  try {
    const raw = await request.text()
    if (raw.length > 2000) return new NextResponse(null, { status: 413 })
    body = JSON.parse(raw)
  } catch {
    return new NextResponse(null, { status: 400 })
  }

  const event_type = typeof body.type === 'string' ? body.type : ''
  const page = typeof body.page === 'string' ? body.page : ''
  if (!EVENTS.has(event_type) || !PAGES.has(page)) return new NextResponse(null, { status: 400 })

  try {
    const service = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
    const { error } = await service.from('utm_events').insert({
      event_type,
      page,
      utm_source: clean(body.source) || 'directo',
      utm_medium: clean(body.medium) || 'directo',
      utm_campaign: clean(body.campaign),
    })
    if (error) return new NextResponse(null, { status: 500 })
  } catch {
    return new NextResponse(null, { status: 500 })
  }
  return new NextResponse(null, { status: 204 })
}
