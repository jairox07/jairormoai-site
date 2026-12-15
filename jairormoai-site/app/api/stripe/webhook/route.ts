import { NextResponse } from 'next/server'
import { getStripe } from '@/lib/stripe'
import { createClient } from '@supabase/supabase-js'
import { sendEmail } from '@/lib/resend'
import { kitPurchaseEmail, esSesionKit } from '@/lib/kit-editor-ia'

const ADMIN_EMAILS = [
  { email: 'jairo.romo@novotech.mx', name: 'Jairo Romo' },
  { email: 'contacto@novotech.mx', name: 'Contacto Novotech' },
]

function createServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
}

export async function POST(request: Request) {
  const body = await request.text()
  const signature = request.headers.get('stripe-signature')

  if (!signature) {
    return NextResponse.json({ error: 'Missing signature' }, { status: 400 })
  }

  let event
  try {
    event = getStripe().webhooks.constructEvent(
      body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET!
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid signature'
    return NextResponse.json({ error: message }, { status: 400 })
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object
    const courseSlug = session.metadata?.courseSlug
    const userId = session.metadata?.userId

    if (courseSlug && userId) {
      const supabase = createServiceClient()

      const { data: course } = await supabase
        .from('courses')
        .select('id')
        .eq('slug', courseSlug)
        .single()

      if (course) {
        await supabase.from('enrollments').upsert({
          user_id: userId,
          course_id: course.id,
          stripe_session_id: session.id,
          progress: {},
        }, { onConflict: 'user_id,course_id' })
      }
    }

    // Kit Editor IA: correo al comprador con sus enlaces de descarga
    if (session.customer_details?.email && (await esSesionKit(session))) {
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin
      await sendEmail({
        to: [{ email: session.customer_details.email, name: session.customer_details.name ?? undefined }],
        subject: 'Tu Kit Editor IA está listo para descargar',
        htmlContent: kitPurchaseEmail(siteUrl, session.id),
      }).catch(() => {})
    }

    // Aviso interno: quién compró, qué, cuánto, con qué cupón y de dónde vino
    let producto = session.metadata?.courseSlug ?? session.metadata?.productName ?? ''
    let cupon = ''
    try {
      const items = await getStripe().checkout.sessions.listLineItems(session.id, { limit: 5 })
      if (!producto) producto = items.data.map((li) => li.description).filter(Boolean).join(' + ')
      const sd = await getStripe().checkout.sessions.retrieve(session.id, { expand: ['discounts.promotion_code'] })
      const d = sd.discounts?.[0]
      const promo = d && typeof d.promotion_code === 'object' && d.promotion_code ? d.promotion_code.code : ''
      cupon = promo
    } catch (err) {
      console.error('[webhook] no pude leer line items/cupón', session.id, err instanceof Error ? err.message : err)
    }
    if (!producto) producto = 'producto (sin nombre)'
    const fecha = new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })
    const customerEmail = session.customer_details?.email ?? session.metadata?.userEmail ?? 'desconocido'
    const nombre = session.customer_details?.name ?? ''
    const monto = `$${((session.amount_total ?? 0) / 100).toFixed(2)} ${(session.currency ?? 'usd').toUpperCase()}`
    const origen = session.client_reference_id || 'directo'
    sendEmail({
      to: ADMIN_EMAILS,
      subject: `💰 Compra: ${producto} — ${customerEmail}`,
      htmlContent: `<p>Nueva compra completada:</p><ul><li><b>Comprador:</b> ${customerEmail}${nombre ? ` (${nombre})` : ''}</li><li><b>Producto:</b> ${producto}</li><li><b>Monto pagado:</b> ${monto}${cupon ? ` — cupón ${cupon}` : ''}</li><li><b>Origen:</b> ${origen}</li><li><b>Fecha:</b> ${fecha}</li><li><b>Sesión Stripe:</b> ${session.id}</li></ul>`,
    }).catch((err) => console.error('[webhook] aviso interno falló', err))
  }

  return NextResponse.json({ received: true })
}
