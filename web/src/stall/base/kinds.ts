/**
 * 摊种发现（docs/stall.md「加一个摊种」）：`kinds/<id>/meta.ts` 同步打进主包（选择界面要用，很小），
 * `kinds/<id>/index.ts` 选中后才动态加载。目录名必须等于 meta.id，两个文件缺一个就不上架。
 */
import type {StallKind, StallKindMeta} from '../contract'

const metas = import.meta.glob<StallKindMeta>('../kinds/*/meta.ts', {eager: true, import: 'default'})
const loaders = import.meta.glob<StallKind>('../kinds/*/index.ts', {import: 'default'})

const dirOf = (path: string) => path.split('/').at(-2) ?? ''

let list: StallKindMeta[] | null = null

/** 已上架的摊种，按 `order` 排。 */
export function kindMetas(): readonly StallKindMeta[] {
  if (list) return list
  const ready = new Set(Object.keys(loaders).map(dirOf))
  list = Object.entries(metas)
    .filter(([path, m]) => m && m.id === dirOf(path) && ready.has(m.id))
    .map(([, m]) => m)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  return list
}

export function kindMeta(id: string): StallKindMeta | null {
  return kindMetas().find(m => m.id === id) ?? null
}

const cache = new Map<string, Promise<StallKind | null>>()

/** 加载摊种本体；加载失败返回 null（下次再试）。 */
export function loadKind(id: string): Promise<StallKind | null> {
  const hit = cache.get(id)
  if (hit) return hit
  const entry = Object.entries(loaders).find(([path]) => dirOf(path) === id)
  if (!entry) return Promise.resolve(null)
  const p = entry[1]()
    .then(k => (k && k.meta?.id === id ? k : null))
    .catch(err => {
      console.warn('[stall] 摊种加载失败', id, err)
      cache.delete(id)
      return null
    })
  cache.set(id, p)
  return p
}
