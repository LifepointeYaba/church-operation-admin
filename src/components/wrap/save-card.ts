import type { WrapData } from "@/lib/wrap-shared"

const W = 1080, H = 1920

/** Draw the last card as a picture sized for a WhatsApp or Instagram status. */
export async function drawWrapCard(w: WrapData): Promise<Blob> {
  const canvas = document.createElement("canvas")
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext("2d")!
  const css = getComputedStyle(document.documentElement)
  const display = css.getPropertyValue("--font-quicksand").trim() || "sans-serif"
  const body = css.getPropertyValue("--font-nunito").trim() || "sans-serif"
  await document.fonts.ready

  c.fillStyle = "#a2c93a"
  c.fillRect(0, 0, W, H)
  c.fillStyle = "rgba(42,42,42,0.16)"
  for (const [x, y, s] of [[-90, 170, 420], [720, 1330, 520], [760, -80, 260]]) {
    c.beginPath()
    c.roundRect(x, y, s, s, [s, 0, s, 0])
    c.fill()
  }
  c.fillStyle = "#ffffff"
  c.beginPath()
  c.roundRect(90, 420, 900, 1010, [150, 40, 150, 40])
  c.fill()

  const logo = new Image()
  logo.src = "/brand/lifepointe-mark.png"
  await logo.decode().then(() => c.drawImage(logo, 170, 510, 170, 170), () => {})

  /** One line, shrunk to fit the width. */
  const line = (text: string, x: number, y: number, size: number, family: string, color: string, max: number, weight = 700) => {
    let s = size
    do c.font = `${weight} ${s}px ${family}`
    while (c.measureText(text).width > max && (s -= 2) > 20)
    c.fillStyle = color
    c.fillText(text, x, y)
  }
  line(`${w.first}’s ${w.year}`, 170, 810, 100, display, "#c2410c", 740)
  const facts: [string, string][] = [
    ["Sundays", String(w.visits)], ...(w.best >= 3 ? [["Streak", String(w.best)] as [string, string]] : []),
    ...(w.twin ? [["Twin match", `${w.twin.same} of ${w.weeks.length}`] as [string, string]] : []), ["My title", w.category],
  ]
  facts.forEach(([label, value], i) => {
    const x = 170 + (i % 2) * 390, y = 950 + Math.floor(i / 2) * 220
    line(label, x, y, 44, body, "#5c544d", 340, 600)
    line(value, x, y + 86, 78, display, "#2a2a2a", 340)
  })
  line("LifePointe Yaba", 90, 1560, 60, display, "#2a2a2a", 900)
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("no image"))), "image/png"))
}

/** Phones open the share sheet; computers download the picture. */
export async function saveWrapCard(w: WrapData) {
  const file = new File([await drawWrapCard(w)], `my-${w.year}-lifepointe-yaba.png`, { type: "image/png" })
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return
    } catch (e) {
      if ((e as Error).name === "AbortError") return // they closed the share sheet
    }
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement("a")
  a.href = url
  a.download = file.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
