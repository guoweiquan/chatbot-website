import { NextResponse } from "next/server"
import { cookies, headers } from "next/headers"
import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs"
import { createClient } from "@supabase/supabase-js"

export const dynamic = "force-dynamic"

export async function GET() {
  try {
    // 兼容 Next 不同版本的 cookies/headers 同步/异步 API
    const cookiesMaybe = cookies() as unknown as Promise<any> | any
    const cookieStore = typeof (cookiesMaybe as any)?.then === "function" ? await (cookiesMaybe as any) : cookiesMaybe
    const routeClient = createRouteHandlerClient({ cookies: () => cookieStore })
    const {
      data: { user },
    } = await routeClient.auth.getUser()

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    const adminClient = supabaseUrl && serviceRoleKey ? createClient(supabaseUrl, serviceRoleKey) : null

    const loggedInDailyLimit = 5
    const guestDailyLimit = 2

    if (user) {
      const { data, error } = await routeClient
        .from("user_chat_limits")
        .select("chat_count, last_chat_at")
        .eq("user_id", user.id)
        .single()
      if (error || !data) {
        return NextResponse.json({ limit: loggedInDailyLimit, count: 0, loggedIn: true })
      }
      const today = new Date().toISOString().split("T")[0]
      const lastDate = new Date(data.last_chat_at).toISOString().split("T")[0]
      const count = today > lastDate ? 0 : data.chat_count
      return NextResponse.json({ limit: loggedInDailyLimit, count, loggedIn: true })
    }

    // guest
    if (!adminClient) {
      return NextResponse.json({ limit: guestDailyLimit, count: 0, loggedIn: false })
    }

    const headersMaybe = headers() as unknown as Promise<any> | any
    const hdrs = typeof (headersMaybe as any)?.then === "function" ? await (headersMaybe as any) : headersMaybe
    const forwardedFor = hdrs.get("x-forwarded-for") || ""
    const ip = forwardedFor.split(",")[0]?.trim() || "127.0.0.1"

    const today = new Date().toISOString().split("T")[0]
    const { data } = await adminClient
      .from("guest_chat_limits")
      .select("chat_count, last_chat_at")
      .eq("ip_address", ip)
      .maybeSingle()

    if (!data) return NextResponse.json({ limit: guestDailyLimit, count: 0, loggedIn: false })

    const lastDate = data.last_chat_at
    const count = today > lastDate ? 0 : data.chat_count
    return NextResponse.json({ limit: guestDailyLimit, count, loggedIn: false })
  } catch (e) {
    return NextResponse.json({ limit: 0, count: 0, loggedIn: false }, { status: 200 })
  }
}


