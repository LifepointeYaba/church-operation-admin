import type { Metadata, Viewport } from "next"
import { wrapByToken } from "@/lib/wrap"
import { WrapMessage } from "../message"
import { WrapView } from "./wrap-view"

// No name here: WhatsApp and email apps show this text when the link is shared.
export const metadata: Metadata = {
  title: { absolute: "Your year at LifePointe Yaba" }, description: "A look back at your Sundays with us.", referrer: "no-referrer",
}
export const viewport: Viewport = { themeColor: "#c2410c", viewportFit: "cover" }
export const dynamic = "force-dynamic"

export default async function WrappedPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const wrap = await wrapByToken(token)
  if (!wrap) return <WrapMessage title="This link isn’t valid"><p>Open the link from your email or WhatsApp message again, or speak to anyone at LifePointe Yaba.</p></WrapMessage>
  return <WrapView token={token} data={wrap.data} test={wrap.test} />
}
