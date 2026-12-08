import { NextResponse } from 'next/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'

export const dynamic = 'force-dynamic'

const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'jairoromo@gmail.com'
const RANGES: Record<string, number | null> = { '7': 7, '30': 30, all: null }
const STRIPE_MAX_SESSIONS = 500

type Row = { event_type: string; utm_source: string; utm_medium: string; utm_campaign: string; total: number }

// Estadísticas de origen: visitas/clics (tabla utm_events) + compras/intentos en Stripe (solo lectura).
export async function GET(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.email !== ADMIN_EMAIL) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const rangeKey = new URL(request.url).searchParams.get('range') ?? '30'
  if (!(rangeKey in RANGES)) return NextResponse.json({ error: 'range inválido' }, { status: 400 })
  const days = RANGES[rangeKey]
  const since = days ? new Date(Date.now() - days * 86_400_000) : null

  // 1) Visitas y clics en comprar, agregados en la base
  const service = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
  const { data, error } = await service.rpc('utm_summary', { since: since ? since.toISOString() : null })
  const eventsError = error ? error.message : null
  const rows = ((data as Row[] | null) ?? []).map((r) => ({ ...r, total: Number(r.total) }))

  // 2) Compras / intentos desde Stripe (solo lectura, con la clave que el proyecto ya usa en el servidor)
  type Stripeish = { ref: string; paid: number; attempts: number; revenueCents: number }
  const byRef = new Map<string, Stripeish>()
  let stripeError: string | null = null
  let stripeTruncated = false
  try {
    const list = getStripe().checkout.sessions.list({
      limit: 100,
      ...(since ? { created: { gte: Math.floor(since.getTime() / 1000) } } : {}),
      expand: ['data.line_items'],
    })
    let seen = 0
    for await (const s of list) {
      if (seen++ >= STRIPE_MAX_SESSIONS) { stripeTruncated = true; break }
      // Solo el Kit Editor IA (el enlace de pago no siempre copia metadata: se identifica por el producto)
      const isKit =
        s.metadata?.product === 'kit-editor-ia' ||
        (s.line_items?.data ?? []).some((li) => /kit\s*editor/i.test(li.description ?? ''))
      if (!isKit) continue
      const ref = s.client_reference_id || 'sin_origen'
      const e = byRef.get(ref) ?? { ref, paid: 0, attempts: 0, revenueCents: 0 }
      e.attempts += 1
      const settled = s.payment_status === 'paid' || s.payment_status === 'no_payment_required'
      if (s.status === 'complete' && settled) {
        e.paid += 1
        e.revenueCents += s.amount_total ?? 0
      }
      byRef.set(ref, e)
    }
  } catch (err) {
    stripeError = err instanceof Error ? err.message : 'Error de Stripe'
  }

  return NextResponse.json({
    range: rangeKey,
    events: rows,
    eventsError,
    stripe: Array.from(byRef.values()).sort((a, b) => b.paid - a.paid || b.attempts - a.attempts),
    stripeError,
    stripeTruncated,
  })
}
