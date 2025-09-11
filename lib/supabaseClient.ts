"use client"

import { createClient, type SupabaseClient } from "@supabase/supabase-js"

let cachedClient: SupabaseClient | null = null

export function getSupabase(): SupabaseClient | null {
	if (cachedClient) return cachedClient
	const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
	const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
	if (!supabaseUrl || !supabaseAnonKey) {
		if (typeof window !== "undefined") {
			// eslint-disable-next-line no-console
			console.warn("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY")
		}
		return null
	}
	cachedClient = createClient(supabaseUrl, supabaseAnonKey)
	return cachedClient
}
