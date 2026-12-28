"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { unsubscribeAction } from "../../actions"

export function UnsubscribeButton({ token }: { token: string }) {
  const [state, setState] = useState<"ask" | "busy" | "done" | "invalid" | "error">("ask")
  if (state === "done") return <p role="status">Done. You won’t get year wrap emails from LifePointe Yaba any more. You’re always welcome on Sunday.</p>
  if (state === "invalid") return <p role="status">This link can’t unsubscribe anyone. If it came from a test email, that’s expected.</p>
  return (
    <>
      <p>You won’t get year wrap emails from LifePointe Yaba any more.</p>
      <Button loading={state === "busy"} onClick={async () => {
        setState("busy")
        try { setState((await unsubscribeAction(token)).ok ? "done" : "invalid") } catch { setState("error") }
      }}>Unsubscribe</Button>
      {state === "error" && <p role="alert" className="text-destructive">That didn’t work. Check your connection and try again.</p>}
    </>
  )
}
