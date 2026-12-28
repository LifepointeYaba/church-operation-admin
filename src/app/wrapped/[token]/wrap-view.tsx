"use client"

import { useEffect } from "react"
import { WrapPlayer } from "@/components/wrap/wrap-player"
import type { WrapData } from "@/lib/wrap-shared"
import { openedAction } from "../actions"

/** Full screen on phones, a phone-shaped card on bigger screens. */
export function WrapView({ token, data, test }: { token: string; data: WrapData; test: boolean }) {
  // Recorded from the browser, so mail scanners that only fetch the page don't count as opened.
  useEffect(() => { if (!test) void openedAction(token).catch(() => {}) }, [token, test])
  return (
    <main className="flex h-svh items-center justify-center bg-[#2a1406]">
      <div className="h-full w-full overflow-hidden sm:h-[min(780px,94svh)] sm:w-[420px] sm:rounded-[36px]">
        <WrapPlayer data={data} keyboard />
      </div>
      {test && <p className="pointer-events-none fixed top-7 left-1/2 z-50 -translate-x-1/2 rounded-full bg-black/60 px-3 py-0.5 text-xs font-bold text-white">Test</p>}
    </main>
  )
}
