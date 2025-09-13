import { NextResponse } from "next/server"
export const dynamic = "force-dynamic"
import { createClient } from "@supabase/supabase-js"

export async function GET() {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !serviceKey) {
      return NextResponse.json({ ok: false, error: "Missing Supabase env" }, { status: 200 })
    }
    const admin = createClient(url, serviceKey)

    // 验证 user_chat_limits 表存在与读取权限
    const { data: userLimits, error: userErr } = await admin
      .from("user_chat_limits")
      .select("count(*)", { count: "exact", head: true })

    // 验证 guest_chat_limits 表
    const { error: guestErr } = await admin
      .from("guest_chat_limits")
      .select("count(*)", { count: "exact", head: true })

    // 验证函数存在（尝试调用不会改变状态的方式不可行，这里仅返回是否可调用的错误形态）
    const { error: fn1 } = await admin.rpc("increment_chat_count", { user_id_param: "00000000-0000-0000-0000-000000000000" })
    const { error: fn2 } = await admin.rpc("increment_guest_chat_count", { ip_param: "0.0.0.0" })

    return NextResponse.json({
      ok: true,
      user_chat_limits_ok: !userErr,
      guest_chat_limits_ok: !guestErr,
      increment_chat_count_exists: fn1 ? !fn1.message.includes("function") : true,
      increment_guest_chat_count_exists: fn2 ? !fn2.message.includes("function") : true,
    })
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message })
  }
}


