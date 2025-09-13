import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { createMiddlewareClient } from "@supabase/auth-helpers-nextjs"

export async function middleware(req: NextRequest) {
  const res = NextResponse.next()
  try {
    const supabase = createMiddlewareClient({ req, res })
    // 触发会话刷新，确保后续服务端能读取到最新的会话信息
    await supabase.auth.getSession()
  } catch {
    // 忽略中间件中的错误，继续请求链路
  }
  return res
}

export const config = {
  matcher: ["/(.*)"],
}


