type Hashes = Record<string,string>
let hashes:Hashes = {}

export function selectWorld(manifest:{worldHashes?:Hashes}) {
  hashes = manifest.worldHashes ?? {}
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
