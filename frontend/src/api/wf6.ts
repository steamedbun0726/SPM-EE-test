import http from './http'

/** WF-6 跨模块看板（GET /wf6/stats/overview，权限 stats.view） */
export interface Wf6Overview {
  windowDays: number
  generatedAt: string
  seats: {
    bySpace: unknown[]
    overview: unknown
    occupancy: unknown[]
  }
  rooms: {
    pendingCount: number
    pending: unknown[]
  }
  workOrders: Record<string, unknown>
}

export function overview(days = 7): Promise<Wf6Overview> {
  return http.get('/wf6/stats/overview', { params: { days } }).then((r) => r.data)
}
