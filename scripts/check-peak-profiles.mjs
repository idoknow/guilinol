#!/usr/bin/env node
// 校验 pipeline/peak-profiles.json：座数、参考数、平面尺度、子峰与方位剖面的归一化单调性。
// 用法：npm run check:peaks
import {readFileSync, existsSync} from 'node:fs'

const file = new URL('../pipeline/peak-profiles.json', import.meta.url)
const errors = []

if (!existsSync(file)) {
  console.error('缺少 pipeline/peak-profiles.json')
  process.exit(1)
}

const peaks = JSON.parse(readFileSync(file, 'utf8'))
if (!existsSync(new URL('../pipeline/peaks.json', import.meta.url))) {
  console.error('缺少 pipeline/peaks.json')
  process.exit(1)
}
const peakNames = new Set(
  JSON.parse(readFileSync(new URL('../pipeline/peaks.json', import.meta.url), 'utf8')).map(p => p.name),
)
const names = new Set()
if (peaks.length < 26) errors.push(`座数 ${peaks.length} < 26`)

for (const peak of peaks) {
  const otherPeaks = new Set([...peakNames].filter(n => n !== peak.name))
  const tag = peak.name || '(未命名)'
  if (!peak.name) errors.push(`${tag}：缺 name`)
  if (names.has(peak.name)) errors.push(`${tag}：重名`)
  names.add(peak.name)
  if (!Number.isFinite(peak.heightM)) errors.push(`${tag}：heightM 不是数字`)
  if (!peak.heightSource) errors.push(`${tag}：缺 heightSource`)

  const plan = peak.plan || {}
  if (!(plan.widthM > 0) || !(plan.lengthM > 0)) errors.push(`${tag}：plan 尺寸无效`)
  if (plan.lengthM < plan.widthM) errors.push(`${tag}：plan.lengthM 应不小于 widthM`)
  if (!Number.isFinite(plan.aspect)) errors.push(`${tag}：缺 plan.aspect`)
  if (!(plan.longAxisAzimuth >= 0 && plan.longAxisAzimuth < 180))
    errors.push(`${tag}：longAxisAzimuth ${plan.longAxisAzimuth} 不在 0–180`)
  if (!plan.basis) errors.push(`${tag}：缺 plan.basis`)

  const lobes = peak.lobes || []
  if (!lobes.length) errors.push(`${tag}：缺 lobes`)
  for (const lobe of lobes) {
    if (!lobe.name) errors.push(`${tag}：lobe 缺 name`)
    if (!Number.isFinite(lobe.dx) || !Number.isFinite(lobe.dz)) errors.push(`${tag}：lobe ${lobe.name} 偏移无效`)
    if (!(lobe.heightFraction > 0 && lobe.heightFraction <= 1))
      errors.push(`${tag}：lobe ${lobe.name} heightFraction 不在 (0,1]`)
    if (!(lobe.radiusM > 0)) errors.push(`${tag}：lobe ${lobe.name} radiusM 无效`)
    if (!lobe.basis) errors.push(`${tag}：lobe ${lobe.name} 缺 basis`)
    if (lobe.name !== peak.name && otherPeaks.has(lobe.name))
      errors.push(`${tag}：lobe ${lobe.name} 是另一座山，不能登记成子峰`)
    if (lobe.radiusM > plan.lengthM / 2) errors.push(`${tag}：lobe ${lobe.name} radiusM ${lobe.radiusM} 超过 lengthM/2`)
    const a = (plan.longAxisAzimuth * Math.PI) / 180
    const u = lobe.dx * Math.sin(a) - lobe.dz * Math.cos(a)
    const v = lobe.dx * Math.cos(a) + lobe.dz * Math.sin(a)
    const k = Math.hypot(u / (plan.lengthM / 2), v / (plan.widthM / 2))
    if (k > 1.05) errors.push(`${tag}：lobe ${lobe.name} 在本座平面椭圆外（${k.toFixed(2)} 倍）`)
  }
  if (lobes.length && Math.max(...lobes.map(l => l.heightFraction)) !== 1)
    errors.push(`${tag}：最高子峰 heightFraction 不是 1`)
  if (lobes.length && !lobes.some(l => l.dx === 0 && l.dz === 0 && l.heightFraction === 1))
    errors.push(`${tag}：缺 dx=dz=0、heightFraction=1 的主峰`)

  if (peak.group) {
    const g = peak.group
    if (!g.name) errors.push(`${tag}：group 缺 name`)
    if (!Array.isArray(g.members) || g.members.length < 2) errors.push(`${tag}：group.members 至少 2 项`)
    else {
      if (!g.members.includes(peak.name)) errors.push(`${tag}：group.members 不含本座`)
      for (const m of g.members)
        if (!peakNames.has(m)) errors.push(`${tag}：group.members 里的 ${m} 不是 peaks.json 的山`)
    }
  }

  const refs = peak.refs || []
  if (refs.length < 3) errors.push(`${tag}：参考 ${refs.length} < 3`)
  for (const ref of refs) {
    if (!ref.url || !ref.license) errors.push(`${tag}：参考缺 url 或 license（${ref.title || '?'}）`)
  }

  const profiles = peak.profiles || []
  if (profiles.length < 2) errors.push(`${tag}：剖面 ${profiles.length} < 2`)
  const azimuths = new Set()
  for (const profile of profiles) {
    if (!Number.isFinite(profile.azimuth) || profile.azimuth < 0 || profile.azimuth >= 360)
      errors.push(`${tag}：方位角无效 ${profile.azimuth}`)
    if (azimuths.has(profile.azimuth)) errors.push(`${tag}：方位角重复 ${profile.azimuth}`)
    azimuths.add(profile.azimuth)
    if (!profile.basis) errors.push(`${tag}@${profile.azimuth}°：缺 basis`)
    const points = profile.points || []
    if (points.length < 10 || points.length > 20)
      errors.push(`${tag}@${profile.azimuth}°：点数 ${points.length} 不在 10–20`)
    if (points[0]?.[0] !== 0) errors.push(`${tag}@${profile.azimuth}°：首点相对高度不是 0`)
    if (points.at(-1)?.[0] !== 1) errors.push(`${tag}@${profile.azimuth}°：末点相对高度不是 1`)
    for (let i = 0; i < points.length; i++) {
      const [h, r] = points[i]
      if (!(r > 0)) errors.push(`${tag}@${profile.azimuth}°：第 ${i} 点半径 ${r} ≤ 0`)
      if (i && !(h > points[i - 1][0])) errors.push(`${tag}@${profile.azimuth}°：相对高度在 ${h} 处没有单调升`)
      if (i && r > points[i - 1][1]) errors.push(`${tag}@${profile.azimuth}°：半径在 ${h} 处回升`)
      if (r > 2) errors.push(`${tag}@${profile.azimuth}°：半径 ${r} 超出 2，疑似没归一`)
    }
  }
}

if (errors.length) {
  console.error(errors.slice(0, 40).join('\n'))
  console.error(`共 ${errors.length} 个问题`)
  process.exit(1)
}
console.log(
  `peak-profiles.json 通过：${peaks.length} 座，子峰 ${peaks.reduce((n, p) => n + p.lobes.length, 0)} 个，剖面 ${peaks.reduce((n, p) => n + p.profiles.length, 0)} 条，参考 ${peaks.reduce((n, p) => n + p.refs.length, 0)} 条`,
)
