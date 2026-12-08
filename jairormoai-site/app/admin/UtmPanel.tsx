'use client'
import { useEffect, useMemo, useState } from 'react'

type EventRow = { event_type: string; utm_source: string; utm_medium: string; utm_campaign: string; total: number }
type StripeRow = { ref: string; paid: number; attempts: number; revenueCents: number }
type Resp = {
  range: string
  events: EventRow[]
  eventsError: string | null
  stripe: StripeRow[]
  stripeError: string | null
  stripeTruncated: boolean
}

const RANGES = [
  { id: '7', label: '7 días' },
  { id: '30', label: '30 días' },
  { id: 'all', label: 'Todo' },
] as const

// Misma regla que arma la landing para client_reference_id de Stripe
function refOf(source: string, medium: string, campaign: string) {
  if (source === 'directo' && medium === 'directo' && !campaign) return 'directo'
  return [source, medium].concat(campaign ? [campaign] : []).join('_').slice(0, 200)
}

type Line = {
  key: string
  source: string
  medium: string
  campaign: string
  visits: number
  clicks: number
  paid: number
  attempts: number
  revenueCents: number
  hasStripe: boolean
}

export function UtmPanel() {
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('30')
  const [data, setData] = useState<Resp | null>(null)
  const [failed, setFailed] = useState<{ range: string; message: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/admin/utm?range=${range}`)
      .then(async (r) => {
        const j = await r.json()
        if (!r.ok) throw new Error(j.error || 'Error')
        if (!cancelled) { setData(j); setFailed(null) }
      })
      .catch((e) => { if (!cancelled) setFailed({ range, message: e instanceof Error ? e.message : 'Error' }) })
    return () => { cancelled = true }
  }, [range])

  const fetchError = failed?.range === range ? failed.message : null
  const loading = !fetchError && data?.range !== range

  const lines = useMemo<Line[]>(() => {
    if (!data) return []
    const map = new Map<string, Line>()
    for (const e of data.events) {
      const key = refOf(e.utm_source, e.utm_medium, e.utm_campaign)
      const l = map.get(key) ?? {
        key, source: e.utm_source, medium: e.utm_medium, campaign: e.utm_campaign,
        visits: 0, clicks: 0, paid: 0, attempts: 0, revenueCents: 0, hasStripe: false,
      }
      if (e.event_type === 'visit') l.visits += e.total
      if (e.event_type === 'buy_click') l.clicks += e.total
      map.set(key, l)
    }
    for (const s of data.stripe) {
      const l = map.get(s.ref) ?? {
        key: s.ref, source: s.ref, medium: '', campaign: '',
        visits: 0, clicks: 0, paid: 0, attempts: 0, revenueCents: 0, hasStripe: false,
      }
      l.paid += s.paid
      l.attempts += s.attempts
      l.revenueCents += s.revenueCents
      l.hasStripe = true
      map.set(s.ref, l)
    }
    return Array.from(map.values()).sort((a, b) => b.visits - a.visits || b.paid - a.paid)
  }, [data])

  const totals = useMemo(() => lines.reduce(
    (t, l) => ({
      visits: t.visits + l.visits, clicks: t.clicks + l.clicks,
      paid: t.paid + l.paid, attempts: t.attempts + l.attempts, revenueCents: t.revenueCents + l.revenueCents,
    }),
    { visits: 0, clicks: 0, paid: 0, attempts: 0, revenueCents: 0 },
  ), [lines])

  const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—')
  const usd = (cents: number) => `US$${(cents / 100).toFixed(0)}`

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="font-mono text-[11px] text-gray2 uppercase tracking-[2px]">Origen / UTM — landing /kit-editor-ia</div>
        <div className="flex gap-2">
          {RANGES.map((r) => (
            <button key={r.id} onClick={() => setRange(r.id)} disabled={range === r.id}
              className={`font-mono text-[10px] font-bold uppercase tracking-[1px] px-3 py-1.5 rounded-lg border transition-colors ${range === r.id ? 'bg-cyan/20 border-cyan/40 text-cyan' : 'bg-white/[0.04] border-white/[0.08] text-gray2 hover:text-white'}`}>
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {fetchError && <p className="font-sora text-sm text-red-400">No se pudo cargar: {fetchError}</p>}
      {data?.eventsError && (
        <p className="font-sora text-sm text-amber-400">
          Visitas y clics no disponibles ({data.eventsError}). ¿Ya se aplicó la migración supabase/phase4-utm-events.sql?
        </p>
      )}
      {data?.stripeError && (
        <p className="font-sora text-sm text-amber-400">Compras de Stripe no disponibles: {data.stripeError}</p>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          { label: 'Visitas', value: totals.visits },
          { label: 'Clics en comprar', value: totals.clicks },
          { label: 'Intentos de pago', value: totals.attempts },
          { label: 'Compras', value: totals.paid },
          { label: 'Ingresos', value: usd(totals.revenueCents) },
        ].map((c) => (
          <div key={c.label} className="rounded-2xl border border-white/[0.07] bg-bg2/60 p-5">
            <div className="font-sora font-black text-2xl text-white mb-1">{loading && !data ? '…' : c.value}</div>
            <div className="font-mono text-[10px] text-gray2 uppercase tracking-wider">{c.label}</div>
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-white/[0.07] bg-bg2/40 overflow-x-auto">
        <table className="w-full min-w-[720px]">
          <thead>
            <tr className="border-b border-white/[0.07]">
              {['Origen', 'Medio', 'Campaña', 'Visitas', 'Clics', '% clic', 'Intentos', 'Compras', 'Ingresos'].map((h) => (
                <th key={h} className="px-4 py-3 text-left font-mono text-[10px] uppercase tracking-[2px] text-gray2">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(loading ? [] : lines).map((l) => (
              <tr key={l.key} className="border-b border-white/[0.04] last:border-0">
                <td className="px-4 py-3 font-sora text-sm">{l.source}</td>
                <td className="px-4 py-3 font-mono text-[11px] text-gray2">{l.medium || '—'}</td>
                <td className="px-4 py-3 font-mono text-[11px] text-gray2">{l.campaign || '—'}</td>
                <td className="px-4 py-3 font-mono text-[12px]">{l.visits}</td>
                <td className="px-4 py-3 font-mono text-[12px]">{l.clicks}</td>
                <td className="px-4 py-3 font-mono text-[12px] text-gray2">{pct(l.clicks, l.visits)}</td>
                <td className="px-4 py-3 font-mono text-[12px]">{data?.stripeError ? '—' : l.attempts}</td>
                <td className="px-4 py-3 font-mono text-[12px] text-cyan">{data?.stripeError ? '—' : l.paid}</td>
                <td className="px-4 py-3 font-mono text-[12px]">{l.revenueCents ? usd(l.revenueCents) : '—'}</td>
              </tr>
            ))}
            {!loading && lines.length === 0 && (
              <tr><td colSpan={9} className="px-4 py-12 text-center font-sora text-gray text-sm">Sin datos en este rango.</td></tr>
            )}
            {loading && (
              <tr><td colSpan={9} className="px-4 py-12 text-center font-sora text-gray text-sm">Cargando…</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <p className="font-mono text-[10px] text-gray2 leading-relaxed">
        Visitas y clics: una por sesión del navegador (recargar no suma), sin IP ni datos personales; “directo” = sin UTM.
        Intentos y compras vienen de Stripe por client_reference_id (un intento = checkout abierto). Compras con cupón de 100 % cuentan como compra con US$0.
        {data?.stripeTruncated && ' Stripe: se muestran solo las últimas 500 sesiones del rango.'}
      </p>
    </div>
  )
}
