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
  function index(file) {
    const digest = createHash('sha256').update(readFileSync(join(root,file))).digest('hex').slice(0,20)
    hashes[file] = digest
    const alias = join(dist,address(file))
    mkdirSync(dirname(alias), {recursive:true})
    symlinkSync('../' + basename(file), alias)
  }
  function walk(dir) {
    for (const entry of readdirSync(join(root,dir), {withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
      const file = posix.join(dir,entry.name)
      if (file === 'manifest.json' || file === 'parts') continue
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile()) index(file)
    }
  }
  walk('')
  writeFileSync(manifestFile, JSON.stringify({...manifest, worldHashes:hashes}))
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
  writeFileSync(sw, readFileSync(sw,'utf8').replace('/*world-generation*/\'v1\'',JSON.stringify(hashes['manifest.json'])).replace(/^const WORLD_PRECACHE = .*$/m, 'const WORLD_PRECACHE = '+JSON.stringify(Object.values(precache.world).flat())))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href && existsSync('dist/world/manifest.json')) hashWorld('dist')
