type Hashes = Record<string,string>
let hashes:Hashes = {}

const roadLoads = new Map<string,Promise<unknown>>()

export function selectWorld(manifest:{worldHashes?:Hashes;chunks?:{file:string;h?:string;t?:string}[]}) {
  hashes = {...manifest.worldHashes}
  roadLoads.clear()
  for (const tile of manifest.chunks ?? []) {
    if (tile.h) hashes[tile.file] = tile.h
    if (tile.t) hashes[tile.file.replace(/\.glc$/,'.trees')] = tile.t
  }
}

export function roadIndex<T>(file:string):Promise<T> {
  const existing = roadLoads.get(file)
  if (existing) return existing as Promise<T>
  const selected = hashes
  const load = fetch(worldUrl(file)).then(async response=>{
    if (!response.ok) throw Error(`${file}: ${response.status}`)
    const index = await response.json()
    if (!index.hashes) return index as T
    const prefix = file.slice(0,file.lastIndexOf('/')+1)
    for (const [key,hash] of Object.entries(index.hashes as Hashes)) selected[prefix+key+'.json.gz'] = hash
    return index.data as T
  })
  roadLoads.set(file,load)
  load.catch(()=>{if (roadLoads.get(file) === load) roadLoads.delete(file)})
  return load
}

export function worldUrl(file:string) {
  const hash = hashes[file]
  if (hash) return `/world/${file.replace(/[^/]+$/, name => `${hash}/${name}`)}`
  if (typeof document !== 'undefined' && (file === 'manifest.json' || file === 'opening.bin')) {
    const pinned = document.querySelector<HTMLMetaElement>(`meta[name="world-${file}"]`)?.content
    if (pinned) return pinned
  }
  return `/world/${file}`
}
