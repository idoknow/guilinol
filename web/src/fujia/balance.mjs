/**
 * 角色平衡：全 AI 跑 N 局，每局随机 4 个角色，打印每个角色在场时的胜率和每局用绝技次数。
 * 用法：node --import tsx web/src/fujia/balance.mjs 3000
 * 4 人局均值 25%；任一角色超 32% 或低于 18% 就该再调。
 */
import {aiTurn} from './ai.ts'
import {ROLE_IDS} from './roles.ts'
import {CLOSE_ROUND, newGame, seededRng} from './rules.ts'

const N = Number(process.argv[2]) || 2000
const seats = {}
const wins = {}
const used = {}
for (const r of ROLE_IDS) {
  seats[r] = 0
  wins[r] = 0
  used[r] = 0
}
const rounds = []
for (let seed = 1; seed <= N; seed++) {
  const rng = seededRng(seed * 7919)
  const pool = [...ROLE_IDS]
  const roles = [0, 1, 2, 3].map(() => pool.splice(Math.floor(rng() * pool.length), 1)[0])
  const g = newGame(
    roles.map((role, i) => ({name: `p${i}`, color: '#000', ai: true, role})),
    seed,
  )
  const last = g.seats.map(() => 0)
  let turns = 0
  while (!g.over && turns < 4 * (CLOSE_ROUND + 1)) {
    aiTurn(g)
    turns++
    g.seats.forEach((s, i) => {
      if (s.usedRound !== last[i]) {
        used[s.role]++
        last[i] = s.usedRound
      }
    })
  }
  rounds.push(g.round)
  g.seats.forEach((s, i) => {
    seats[s.role]++
    if (i === g.winner) wins[s.role]++
  })
}
rounds.sort((a, b) => a - b)
console.log(`局数 ${N}，轮数中位 ${rounds[N >> 1]}，90% 分位 ${rounds[Math.floor(N * 0.9)]}`)
for (const r of ROLE_IDS)
  console.log(
    `${r.padEnd(10)} 胜率 ${((wins[r] / seats[r]) * 100).toFixed(1)}%  在场 ${seats[r]} 局  每局绝技 ${(used[r] / seats[r]).toFixed(1)} 次`,
  )
