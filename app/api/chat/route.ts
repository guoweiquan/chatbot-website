import { type NextRequest, NextResponse } from "next/server"

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function POST(request: NextRequest) {
  try {
    const { message } = await request.json()

    if (!message) {
      return NextResponse.json({ error: "Message is required" }, { status: 400 })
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
