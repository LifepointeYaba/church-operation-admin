/** Simple centred page for links that don't lead to a wrap. */
export function WrapMessage({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 bg-background px-6 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/lifepointe-mark.png" alt="LifePointe" className="size-16" />
      <h1 className="text-2xl font-bold">{title}</h1>
      <div className="max-w-md space-y-4 text-muted-foreground">{children}</div>
    </main>
  )
}
