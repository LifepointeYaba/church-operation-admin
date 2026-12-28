import { Skeleton } from "@/components/ui/skeleton"
import { HeaderSkeleton, PageLoading, TableSkeleton } from "@/components/page-skeletons"

export default function Loading() {
  return (
    <PageLoading label="year wrap">
      <HeaderSkeleton action />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20" />)}</div>
      <TableSkeleton rows={10} cols={5} />
    </PageLoading>
  )
}
