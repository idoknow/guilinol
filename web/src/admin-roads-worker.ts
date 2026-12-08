/**
 * 管理后台交通地图的路网（IDOK-1160）：在 worker 里下载并解析世界包的 roads/graph.json.gz（约 5 MB，解压 32 MB），
 * 把车道合并成路段（同一对节点的多条车道算一段），按道路等级排好，以 Float32Array 交回主线程。
 * 消息：收 {url}，回 RoadNet（见 admin-traffic-map.ts）或 {error}。
 */
type GraphNode = {id: number; x: number; z: number}
type GraphLane = {
  from: number
  to: number
  kind: string
  cls?: string
  street?: string
  limit?: number
  oneway?: boolean
}

/** 道路等级 → 绘制层：0 主干道、1 次干道、2 支路、3 内部道路、4 非机动车道 */
const TIER: Record<string, number> = {
  motorway: 0,
  trunk: 0,
  primary: 0,
  secondary: 1,
  tertiary: 1,
  residential: 2,
  unclassified: 2,
  living_street: 2,
  service: 3,
  cycleway: 4,
}
const TIERS = 5

type Seg = {
  a: GraphNode
  b: GraphNode
  tier: number
  cls: number
  street: number
  limit: number
  lanes: number
  oneway: boolean
}

self.onmessage = async (event: MessageEvent<{url: string}>) => {
  try {
    const response = await fetch(event.data.url)
    if (!response.ok) throw Error(`路网文件 ${response.status}`)
    const bytes = await response.arrayBuffer()
    const head = new Uint8Array(bytes, 0, 2)
    const body =
      head[0] === 0x1f && head[1] === 0x8b
        ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
        : bytes
    const graph = JSON.parse(await new Response(body).text()) as {nodes: GraphNode[]; lanes: GraphLane[]}
    const nodes = new Map<number, GraphNode>()
    for (const node of graph.nodes) nodes.set(node.id, node)
    const names = ['']
    const nameIndex = new Map<string, number>([['', 0]])
    const classes: string[] = []
    const classIndex = new Map<string, number>()
    const segs = new Map<string, Seg>()
    let minX = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxZ = -Infinity
    for (const lane of graph.lanes) {
      const a = nodes.get(lane.from),
        b = nodes.get(lane.to)
      if (!a || !b) continue
      const key = lane.from < lane.to ? `${lane.from}_${lane.to}` : `${lane.to}_${lane.from}`
      const seg = segs.get(key)
      if (seg) {
        seg.lanes++
        continue
      }
      const cls = lane.cls ?? lane.kind
      let clsId = classIndex.get(cls)
      if (clsId === undefined) {
        clsId = classes.push(cls) - 1
        classIndex.set(cls, clsId)
      }
      const street = lane.street ?? ''
      let streetId = nameIndex.get(street)
      if (streetId === undefined) {
        streetId = names.push(street) - 1
        nameIndex.set(street, streetId)
      }
      segs.set(key, {
        a,
        b,
        tier: TIER[cls] ?? (lane.kind === 'motor' ? 2 : 4),
        cls: clsId,
        street: streetId,
        limit: lane.limit ?? 0,
        lanes: 1,
        oneway: !!lane.oneway,
      })
      minX = Math.min(minX, a.x, b.x)
      maxX = Math.max(maxX, a.x, b.x)
      minZ = Math.min(minZ, a.z, b.z)
      maxZ = Math.max(maxZ, a.z, b.z)
    }
    const sorted = [...segs.values()].sort((p, q) => p.tier - q.tier)
    const n = sorted.length
    const coords = new Float32Array(n * 4)
    const tier = new Uint8Array(n),
      cls = new Uint8Array(n),
      limit = new Uint8Array(n),
      lanes = new Uint8Array(n),
      oneway = new Uint8Array(n)
    const street = new Uint16Array(n)
    const offsets = new Array<number>(TIERS + 1).fill(n)
    for (let i = n - 1; i >= 0; i--) {
      const s = sorted[i]
      coords.set([s.a.x, s.a.z, s.b.x, s.b.z], i * 4)
      tier[i] = s.tier
      cls[i] = s.cls
      limit[i] = Math.min(255, s.limit)
      lanes[i] = Math.min(255, s.lanes)
      oneway[i] = s.oneway ? 1 : 0
      street[i] = s.street
      offsets[s.tier] = i
    }
    for (let t = TIERS - 1; t >= 0; t--) offsets[t] = Math.min(offsets[t], offsets[t + 1])
    ;(self as unknown as Worker).postMessage(
      {
        count: n,
        lanes: graph.lanes.length,
        bbox: [minX, minZ, maxX, maxZ],
        offsets,
        coords,
        tier,
        cls,
        limit,
        laneCount: lanes,
        oneway,
        street,
        names,
        classes,
      },
      [coords.buffer, tier.buffer, cls.buffer, limit.buffer, lanes.buffer, oneway.buffer, street.buffer],
    )
  } catch (error) {
    ;(self as unknown as Worker).postMessage({error: error instanceof Error ? error.message : String(error)})
  }
}
