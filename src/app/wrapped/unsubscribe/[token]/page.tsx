import type { Metadata } from "next"
import { WrapMessage } from "../../message"
import { UnsubscribeButton } from "./unsubscribe-button"

export const metadata: Metadata = { title: { absolute: "Unsubscribe · LifePointe Yaba" }, referrer: "no-referrer" }

// Asks first: mail scanners open every link in an email, and that must not unsubscribe anyone.
export default async function UnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <WrapMessage title="Stop these emails?"><UnsubscribeButton token={token} /></WrapMessage>
}
