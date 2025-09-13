import { type NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs"
import { createClient } from "@supabase/supabase-js"

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function POST(request: NextRequest) {
  try {
    const { message } = await request.json()

    if (!message) {
      return NextResponse.json({ error: "Message is required" }, { status: 400 })
    }

    // 1) 建立 Supabase 客户端
    const routeClient = createRouteHandlerClient({ cookies })
    const {
      data: { user },
    } = await routeClient.auth.getUser()

    // 可选的管理员客户端（用于访客 IP 表）
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    const adminClient = supabaseUrl && serviceRoleKey ? createClient(supabaseUrl, serviceRoleKey) : null

    // 2) 获取请求 IP（用于访客限制）
    const forwardedFor = request.headers.get("x-forwarded-for") || ""
    const ip = forwardedFor.split(",")[0]?.trim() || (request as any).ip || "127.0.0.1"

    // 3) 按文档校验日次数
    const loggedInDailyLimit = 5
    const guestDailyLimit = 2

    async function checkLoggedInUserLimit(): Promise<{ allowed: boolean; message?: string }> {
      // 读取用户记录
      const { data, error } = await routeClient
        .from("user_chat_limits")
        .select("chat_count, last_chat_at")
        .eq("user_id", user!.id)
        .single()

      if (error || !data) {
        return { allowed: false, message: "用户额度未初始化，请稍后重试。" }
      }

      const today = new Date().toISOString().split("T")[0]
      const lastDate = new Date(data.last_chat_at).toISOString().split("T")[0]

      if (today > lastDate) {
        // 新的一天，重置为 1
        const { error: updateErr } = await routeClient
          .from("user_chat_limits")
          .update({ chat_count: 1, last_chat_at: new Date().toISOString() })
          .eq("user_id", user!.id)
        if (updateErr) return { allowed: false, message: "更新额度失败，请稍后重试。" }
        return { allowed: true }
      }

      if (data.chat_count < loggedInDailyLimit) {
        // 调用函数自增，避免竞态
        const { error: rpcErr } = await routeClient.rpc("increment_chat_count", { user_id_param: user!.id })
        if (rpcErr) return { allowed: false, message: "更新额度失败，请稍后重试。" }
        return { allowed: true }
      }
      return { allowed: false, message: "今日对话次数已用尽（登录用户）。" }
    }

    async function checkGuestLimit(): Promise<{ allowed: boolean; message?: string }> {
      if (!adminClient) {
        // 无管理员 Key 时，退化为仅放行但提示配置
        return { allowed: true }
      }

      const today = new Date().toISOString().split("T")[0]
      const { data } = await adminClient
        .from("guest_chat_limits")
        .select("chat_count, last_chat_at")
        .eq("ip_address", ip)
        .maybeSingle()

      if (!data) {
        const { error: insertErr } = await adminClient
          .from("guest_chat_limits")
          .insert({ ip_address: ip, chat_count: 1, last_chat_at: today })
        if (insertErr) return { allowed: false, message: "访客额度初始化失败，请稍后重试。" }
        return { allowed: true }
      }

      const lastDate = data.last_chat_at
      if (today > lastDate) {
        const { error: updateErr } = await adminClient
          .from("guest_chat_limits")
          .update({ chat_count: 1, last_chat_at: today })
          .eq("ip_address", ip)
        if (updateErr) return { allowed: false, message: "访客额度刷新失败，请稍后重试。" }
        return { allowed: true }
      }

      if (data.chat_count < guestDailyLimit) {
        const { error: rpcErr } = await adminClient.rpc("increment_guest_chat_count", { ip_param: ip })
        if (rpcErr) return { allowed: false, message: "访客额度更新失败，请稍后重试。" }
        return { allowed: true }
      }
      return { allowed: false, message: "今日对话次数已用尽（访客）。" }
    }

    if (user) {
      const { allowed, message: limitMsg } = await checkLoggedInUserLimit()
      if (!allowed) {
        return NextResponse.json({ error: limitMsg || "已达今日次数上限。" }, { status: 429 })
      }
    } else {
      const { allowed, message: limitMsg } = await checkGuestLimit()
      if (!allowed) {
        return NextResponse.json({ error: limitMsg || "已达今日次数上限。" }, { status: 429 })
      }
    }

    let retries = 4
    let lastError: Error | null = null

    while (retries > 0) {
      try {
        const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer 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",
          },
          body: JSON.stringify({
            model: "qwen/qwen3-coder:free",
            messages: [
              {
                role: "user",
                content: message,
              },
            ],
          }),
        })

        if (response.status === 429) {
          retries--
          if (retries > 0) {
            const delayTime = (5 - retries) * 4000 + 4000
            console.log(`[v0] Rate limited, retrying in ${delayTime / 1000} seconds...`)
            await delay(delayTime)
            continue
          } else {
            return NextResponse.json(
              {
                error: "服务器繁忙，免费模型使用频率限制严格。请等待15秒后重试，或考虑升级到付费模型。",
              },
              { status: 429 },
            )
          }
        }

        if (!response.ok) {
          const errorText = await response.text()
          console.error(`[v0] OpenRouter API error: ${response.status} - ${errorText}`)
          throw new Error(`OpenRouter API error: ${response.status}`)
        }

        const data = await response.json()
        const botReply = data.choices[0]?.message?.content || "抱歉，我无法处理你的请求。"

        return NextResponse.json({ reply: botReply })
      } catch (error) {
        lastError = error as Error
        retries--

        if (retries > 0) {
          console.log(`[v0] Request failed, retrying... (${retries} attempts left)`)
          await delay(3000)
        }
      }
    }

    throw lastError || new Error("All retries failed")
  } catch (error) {
    console.error("Chat API error:", error)

    let errorMessage = "服务器错误，请稍后重试。"

    if (error instanceof Error) {
      if (error.message.includes("429")) {
        errorMessage = "服务器繁忙，免费模型使用频率限制严格。请等待15秒后重试，或考虑升级到付费模型。"
      } else if (error.message.includes("fetch")) {
        errorMessage = "网络连接失败，请检查网络连接后重试。"
      }
    }

    return NextResponse.json({ error: errorMessage }, { status: 500 })
  }
}
