import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync} from 'node:fs'
import {basename, dirname, join, posix, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

export function hashWorld(dist) {
  const root = join(dist, 'world')
  const manifestFile = join(root, 'manifest.json')
  const manifest = JSON.parse(readFileSync(manifestFile))
  const hashes = Object.create(null)
  const address = file => hashes[file] ? '/world/' + posix.join(posix.dirname(file), hashes[file], posix.basename(file)) : '/world/' + file
  function index(file, content) {
    const digest = createHash('sha256').update(content ?? readFileSync(join(root,file))).digest('hex').slice(0,8)
    hashes[file] = digest
    const alias = join(dist,address(file))
    mkdirSync(dirname(alias), {recursive:true})
    if (content) writeFileSync(alias,content)
    else symlinkSync('../' + basename(file), alias)
  }
  function walk(dir) {
    for (const entry of readdirSync(join(root,dir), {withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
      const file = posix.join(dir,entry.name)
      if (file === 'manifest.json' || file === 'parts') continue
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile() && !roadIndexes.includes(file)) index(file)
    }
  }
  const roadIndexes = ['roads/cells.json','roads/parking/index.json']
  walk('')
  const compact = {...hashes}
  for (const tile of manifest.chunks) {
    const trees = tile.file.replace(/\.glc$/,'.trees')
    tile.h = hashes[tile.file]; tile.t = hashes[trees]
    delete compact[tile.file]; delete compact[trees]
  }
  for (const file of roadIndexes) {
    if (!existsSync(join(root,file))) continue
    const prefix = posix.dirname(file)+'/'
    const cells = Object.create(null)
    for (const name of Object.keys(compact)) {
      if (!name.startsWith(prefix) || !/^-?\d+_-?\d+\.json\.gz$/.test(name.slice(prefix.length))) continue
      cells[basename(name,'.json.gz')] = compact[name]; delete compact[name]
    }
    index(file,JSON.stringify({data:JSON.parse(readFileSync(join(root,file))),hashes:cells}))
    compact[file] = hashes[file]
  }
  writeFileSync(manifestFile, JSON.stringify({...manifest, worldHashes:compact}))
  index('manifest.json')
  for (const entry of ['index.html','admin/index.html']) {
    const path = join(dist,entry)
    const bootstrap = ['manifest.json','opening.bin'].filter(file=>hashes[file]).map(file=>`<meta name="world-${file}" content="${address(file)}">`).join('')
    writeFileSync(path, readFileSync(path,'utf8').replace('</head>',bootstrap+'</head>').replace(/href="\.\/world\/([^"<>]+)"/g, (_,file)=>`href="${address(file)}"`))
  }
  const precachePath = join(dist,'precache-manifest.json')
  const precache = JSON.parse(readFileSync(precachePath))
  for (const [group,paths] of Object.entries(precache.world)) precache.world[group] = paths.map(path=>path.startsWith('/world/') ? address(path.slice(7)) : path)
  writeFileSync(precachePath, JSON.stringify(precache))
  const sw = join(dist,'sw',precache.build)
  const tiles = manifest.chunks.map(tile=>address(tile.file))
  writeFileSync(sw, readFileSync(sw,'utf8').replace('/*__LIVE_TILES__*/[]',JSON.stringify(tiles)).replace(/^const WORLD_PRECACHE = .*$/m, 'const WORLD_PRECACHE = '+JSON.stringify(Object.values(precache.world).flat())))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href && existsSync('dist/world/manifest.json')) hashWorld('dist')
