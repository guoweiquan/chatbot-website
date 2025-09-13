"use client"

import type React from "react"

import { useState, useRef, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card } from "@/components/ui/card"
import { Send, Bot, User, Clock, LogIn } from "lucide-react"
import { getSupabase } from "@/lib/supabaseClient"

interface Message {
  id: number
  text: string
  isBot: boolean
  timestamp: Date
}

export default function ChatbotPage() {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 1,
      text: "你好！我是你的AI助手，有什么可以帮助你的吗？",
      isBot: true,
      timestamp: new Date(),
    },
  ])
  const [inputText, setInputText] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const [chatLimit, setChatLimit] = useState<number | null>(null)
  const [chatCount, setChatCount] = useState<number>(0)
  const [loggedIn, setLoggedIn] = useState<boolean>(false)
  const lastRequestTime = useRef<number>(0)
  const MIN_REQUEST_INTERVAL = 15000 // 增加到15秒最小间隔

  // 初始化读取会话 & 订阅变更
  useEffect(() => {
    const supabase = getSupabase()
    if (!supabase) return
    supabase.auth.getUser().then(({ data }) => {
      setUserEmail(data.user?.email ?? null)
    })
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserEmail(session?.user?.email ?? null)
      // 登录状态变化后刷新额度
      refreshQuota()
    })
    return () => {
      authListener?.subscription?.unsubscribe?.()
    }
  }, [])

  // 初次加载获取额度
  useEffect(() => {
    refreshQuota()
  }, [])

  const refreshQuota = async () => {
    try {
      const res = await fetch("/api/user-status", { cache: "no-store" })
      if (!res.ok) return
      const data = await res.json()
      setChatLimit(data.limit ?? null)
      setChatCount(data.count ?? 0)
      setLoggedIn(!!data.loggedIn)
    } catch {}
  }

  // Google 登录
  const handleGoogleLogin = async () => {
    const supabase = getSupabase()
    if (!supabase) {
      alert("缺少 Supabase 环境变量：NEXT_PUBLIC_SUPABASE_URL 或 NEXT_PUBLIC_SUPABASE_ANON_KEY。请检查 .env.local 并重启开发服务器。")
      return
    }
    const redirectTo = window.location.origin
    await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo },
    })
  }

  const handleSignOut = async () => {
    const supabase = getSupabase()
    if (!supabase) return
    await supabase.auth.signOut()
    setUserEmail(null)
  }

  useEffect(() => {
    let interval: NodeJS.Timeout
    if (countdown > 0) {
      interval = setInterval(() => {
        setCountdown((prev) => prev - 1)
      }, 1000)
    }
    return () => clearInterval(interval)
  }, [countdown])

  const handleSendMessage = async () => {
    if (!inputText.trim() || isLoading || countdown > 0) return

    // 如果已知额度且已用尽，则直接提示
    if (chatLimit !== null && chatCount >= chatLimit) {
      const errorMessage: Message = {
        id: messages.length + 1,
        text: loggedIn ? "今日对话次数已用尽（登录用户）。" : "今日对话次数已用尽（访客）。",
        isBot: true,
        timestamp: new Date(),
      }
      setMessages((prev) => [...prev, errorMessage])
      return
    }

    const now = Date.now()
    const timeSinceLastRequest = now - lastRequestTime.current

    if (timeSinceLastRequest < MIN_REQUEST_INTERVAL) {
      const waitTime = Math.ceil((MIN_REQUEST_INTERVAL - timeSinceLastRequest) / 1000)
      setCountdown(waitTime)
      const errorMessage: Message = {
        id: messages.length + 1,
        text: `请等待 ${waitTime} 秒后再发送消息。免费模型有严格的使用频率限制。`,
        isBot: true,
        timestamp: new Date(),
      }
      setMessages((prev) => [...prev, errorMessage])
      return
    }

    const userMessage: Message = {
      id: messages.length + 1,
      text: inputText,
      isBot: false,
      timestamp: new Date(),
    }

    setMessages((prev) => [...prev, userMessage])
    const currentInput = inputText
    setInputText("")
    setIsLoading(true)

    lastRequestTime.current = now

    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 90000)

      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ message: currentInput }),
        signal: controller.signal,
      })

      clearTimeout(timeoutId)

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || `请求失败 (${response.status})`)
      }

      const data = await response.json()

      if (data.error) {
        throw new Error(data.error)
      }

      const botMessage: Message = {
        id: messages.length + 2,
        text: data.reply,
        isBot: true,
        timestamp: new Date(),
      }
      setMessages((prev) => [...prev, botMessage])
      setCountdown(15)
      // 成功后刷新额度
      refreshQuota()
    } catch (error) {
      console.error("发送消息失败:", error)

      let errorText = "抱歉，发送消息时出现错误，请稍后重试。"

      if (error instanceof Error) {
        if (error.name === "AbortError") {
          errorText = "请求超时，请稍后重试。"
        } else if (error.message.includes("服务器繁忙")) {
          errorText = `${error.message}`
          setCountdown(15)
        } else if (error.message.includes("今日对话次数已用尽")) {
          // 来自后端 429 的信息
          errorText = error.message
        } else if (error.message.includes("网络")) {
          errorText = "网络连接失败，请检查网络后重试。"
        }
      }

      const errorMessage: Message = {
        id: messages.length + 2,
        text: errorText,
        isBot: true,
        timestamp: new Date(),
      }
      setMessages((prev) => [...prev, errorMessage])
      // 失败也尝试刷新额度（例如 429）
      refreshQuota()
    } finally {
      setIsLoading(false)
    }
  }

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      handleSendMessage()
    }
  }

  const exhausted = chatLimit !== null && chatCount >= chatLimit
  const isButtonDisabled = !inputText.trim() || isLoading || countdown > 0 || exhausted

  return (
    <div className="flex flex-col h-screen bg-background">
      <div className="border-b border-border p-4">
        <div className="max-w-4xl mx-auto flex justify-end items-center gap-3">
          {userEmail ? (
            <>
              <span className="text-sm text-foreground/80">已登录：{userEmail}</span>
              <Button variant="secondary" onClick={handleSignOut}>退出登录</Button>
            </>
          ) : (
            <Button onClick={handleGoogleLogin} className="bg-primary hover:bg-primary/90">
              <LogIn className="w-4 h-4 mr-2" /> 使用 Google 登录
            </Button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="max-w-4xl mx-auto">
          <h1 className="text-2xl font-bold text-center mb-8 text-foreground">AI 聊天助手</h1>

          <div className="mb-4 text-center text-sm text-muted-foreground">
            {chatLimit !== null ? (
              <span>
                今日剩余对话次数：{Math.max(0, (chatLimit ?? 0) - chatCount)}/{chatLimit} {loggedIn ? "(登录用户)" : "(访客)"}
              </span>
            ) : (
              <span>正在获取今日对话额度...</span>
            )}
          </div>

          {messages.map((message) => (
            <div key={message.id} className={`flex gap-3 ${message.isBot ? "justify-start" : "justify-end"}`}>
              {message.isBot && (
                <div className="flex-shrink-0 w-8 h-8 bg-accent rounded-full flex items-center justify-center">
                  <Bot className="w-4 h-4 text-accent-foreground" />
                </div>
              )}

              <Card
                className={`max-w-xs md:max-w-md lg:max-w-lg p-4 ${
                  message.isBot ? "bg-background border-border" : "bg-card border-border"
                }`}
              >
                <p className={`text-sm leading-relaxed ${message.isBot ? "text-foreground" : "text-card-foreground"}`}>
                  {message.text}
                </p>
                <p className="text-xs text-muted-foreground mt-2">
                  {message.timestamp.toLocaleTimeString("zh-CN", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              </Card>

              {!message.isBot && (
                <div className="flex-shrink-0 w-8 h-8 bg-primary rounded-full flex items-center justify-center">
                  <User className="w-4 h-4 text-primary-foreground" />
                </div>
              )}
            </div>
          ))}

          {isLoading && (
            <div className="flex gap-3 justify-start">
              <div className="flex-shrink-0 w-8 h-8 bg-accent rounded-full flex items-center justify-center">
                <Bot className="w-4 h-4 text-accent-foreground" />
              </div>
              <Card className="max-w-xs md:max-w-md lg:max-w-lg p-4 bg-background border-border">
                <p className="text-sm text-foreground">正在思考中...</p>
              </Card>
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-border bg-background p-4">
        <div className="max-w-4xl mx-auto">
          <div className="flex gap-2">
            <Input
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyPress={handleKeyPress}
              placeholder={countdown > 0 ? `请等待 ${countdown} 秒...` : "输入你的消息..."}
              className="flex-1 bg-input border-border focus:ring-ring"
              disabled={isLoading || countdown > 0}
            />
            <Button
              onClick={handleSendMessage}
              disabled={isButtonDisabled}
              className="bg-secondary hover:bg-secondary/90 text-secondary-foreground min-w-[60px]"
            >
              {countdown > 0 ? (
                <div className="flex items-center gap-1">
                  <Clock className="w-4 h-4" />
                  <span className="text-xs">{countdown}</span>
                </div>
              ) : (
                <Send className="w-4 h-4" />
              )}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground mt-2 text-center">
            按 Enter 发送消息，Shift + Enter 换行 | 免费模型每15秒只能发送一条消息
            {countdown > 0 && <span className="text-orange-500 ml-2">还需等待 {countdown} 秒</span>}
          </p>
        </div>
      </div>
    </div>
  )
}
