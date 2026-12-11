import type {ObjectBucket,SqlDatabase} from './db-types'
export interface Env {
  cheatCaptureUpload?:(request:Request,account:SessionAccount)=>Promise<Response>
  traceTile?:(uid:number)=>Promise<Response>
  traceStatus?:()=>Promise<Response>
  traceAdmin?:(path:string,request:Request,actor:string)=>Promise<Response>
  helicopter?:(user:string,action:string,body:Record<string,unknown>)=>Promise<unknown>
  /** IDOK-934 服务端权威经济（server/economy.mjs）；没有时按旧逻辑运行。 */
  economy?:{
    settle:(user:string,txs:import('./economy').SettleTx[])=>Promise<{balance:number;results:unknown[]}>
    wallet:(user:string)=>Promise<{balance:number}>
  }
  economyAdmin?:(path:string,request:Request,actor:string)=>Promise<Response>
  /** IDOK-934 物品所有权核对（server/ownership.mjs）：按购买流水过滤上传的存档。 */
  ownership?:(user:string,prev:unknown,next:any)=>Promise<{save:any;removed:string[]}>
  fujiaRooms?:{
    list:(user:string)=>Promise<unknown>
    act:(user:SessionAccount,body:unknown)=>Promise<unknown>
    poll:(user:string,id:string,after:number,v:number,wait:number,idle:number)=>Promise<unknown>
  }
  fishing?:{record:(user:string,body:unknown)=>Promise<unknown>,boards:(zone:string|null)=>Promise<unknown>}
  updateCards?:(request:Request, path:string)=>Promise<Response>
  mpAdmin?:(path:string,request:Request,actor:string)=>Promise<Response>
  appealTriage?:(input:{uid:number;userId:string;banRecordId:string|null;body:string})=>Promise<{ownerMismatch?:boolean;recordId?:string|null;triage?:Record<string,unknown>|null}>
  smokeAdmin?:(request:Request,user:string)=>Promise<Response>
  gfxAdmin?:(request:Request,user:string)=>Promise<Response>
  screenAdmin?:(request:Request,user:string)=>Promise<Response>
  npcAdmin?:(request:Request)=>Promise<Response>
  trafficAdmin?:(request:Request)=>Promise<Response>
  /** 运营面板「世界 › 时间与天气」：全服时辰、各区县天气、天气核对拒绝记录（server/world-admin.mjs）。 */
  worldAdmin?:(request:Request)=>Promise<Response>
  RT_JOIN_SECRET?: string
  perfQuery?:(path:string,params:URLSearchParams,runner?:(path:string,params:URLSearchParams)=>Promise<Response>)=>Promise<Response>
  clientIp?: string
  acceptsVerifiedIp?: boolean
  loginEvent?:(ip:string,kind:'login-attempt'|'login-failed',subject:string|null)=>Promise<boolean>
  countProtection?:(category:string)=>Promise<unknown>
  DB: SqlDatabase; FEEDBACK:ObjectBucket; BRIDGE_TOKEN?:string; EMAIL_DEV_LOG?: string; GLOL_DEBUG?: string; RESEND_API_KEY?: string; FEEDBACK_AUTO_APPROVE_EMAILS?: string
  /** 聚合登录：全部来自 Pages 环境变量/secret，不进 D1、后台不暴露 */
  SOCIAL_APPID?: string
  SOCIAL_APPKEY?: string
  SOCIAL_ENABLED?: string
  SOCIAL_HOST?: string
  SOCIAL_REDIRECT?: string
}
/**
 * 经源站代理核验过的客户端 IP；拿不到时返回 null。
 * 只认 acceptsVerifiedIp（入口确认请求来自本机代理）+ 代理写入的核验头，客户端自带的转发头一律不采信。
 * 返回 null 时**不豁免限流**：发码/发起类动作进一个宽松的全局共享桶（limitIp），
 * 失败登录和验证码尝试改按目标账号/邮箱计数（limitTarget、checkLoginIp/failedLoginIp），
 * 这样没有可信 IP 时，一个人刷失败也只会锁住他尝试的那个账号，而不是全服。
 */
export function requestIp(request:Request, env:Pick<Env,'acceptsVerifiedIp'>):string|null {
  return env.acceptsVerifiedIp===true ? trustedLoginIp(request) : null
}
export function trustedLoginIp(request:Request):string|null {
  if(request.headers.get('X-Glol-Ip-Trusted')!=='1')return null
  const ip=request.headers.get('CF-Connecting-IP')?.trim()
  return ip && /^[0-9a-fA-F:.]{2,45}$/.test(ip) ? ip : null
}
/** 没有可信 IP 时发码/发起类动作共用的限流桶键（合法 IP 不会等于它）。 */
export const SHARED_IP='shared'
/** 共享桶阈值是单 IP 阈值的倍数：全站无可信 IP 的玩家挤在一个桶里，必须足够宽松。 */
export const SHARED_IP_FACTOR=100
export const ipBucket=(ip:string|null)=>ip??SHARED_IP
export const ipMax=(ip:string|null,max:number)=>ip?max:max*SHARED_IP_FACTOR
/** 按目标计数的键：有可信 IP 用 IP，否则用规范化后的邮箱/账号的哈希。 */
async function targetBucket(ip:string|null,target:string){
  return ip??`t:${await hash(target.trim().toLowerCase())}`
}
const LOGIN_FAILED_MAX=5
/** 按目标计数时比账号锁（8 次）宽一档，让账号锁先生效、文案不变。 */
const LOGIN_FAILED_TARGET_MAX=10
const loginFailedMax=(ip:string|null)=>ip?LOGIN_FAILED_MAX:LOGIN_FAILED_TARGET_MAX
export async function checkLoginIp(db:SqlDatabase,ip:string|null,target:string) {
  const row=await db.prepare('SELECT hits,until FROM rate_limits WHERE key=?').bind(`login-failed:${await targetBucket(ip,target)}`).first<{hits:number;until:number}>()
  if(row && row.hits>=loginFailedMax(ip) && row.until>now()) limited()
}
export async function failedLoginIp(db:SqlDatabase,ip:string|null,target:string) {
  const time=now(), max=loginFailedMax(ip)
  const row=await db.prepare(`INSERT INTO rate_limits(key,until,hits) VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET
    hits=CASE WHEN rate_limits.until<=? THEN 1 ELSE rate_limits.hits+1 END,
    until=CASE WHEN rate_limits.until<=? OR rate_limits.hits=? THEN excluded.until ELSE rate_limits.until END
    WHERE rate_limits.until<=? OR rate_limits.hits<? RETURNING hits`).bind(`login-failed:${await targetBucket(ip,target)}`,time+900,time,time,max-1,time,max).first<{hits:number}>()
  if(!row || row.hits>=max) limited()
}
export const lifetime = 30 * 86400
export const now = () => Math.floor(Date.now()/1000)
export class Problem extends Error {
  constructor(readonly status:number, readonly code:string, message:string) { super(message) }
}
/** 唯一约束冲突：SQLite 给消息，PostgreSQL 给 code=23505（消息里是 duplicate key）。 */
export function isUniqueViolation(error: unknown) {
  const code = (error as { code?: string } | null)?.code
  const message = error instanceof Error ? error.message : ''
  return code === '23505' || /UNIQUE constraint|PRIMARY KEY|duplicate key/i.test(message)
}
export type BanState = { banned_at: number; ban_reason: string }
export function checkBan(user: BanState | null) {
  if (user?.banned_at) throw new Problem(403,'banned','账号已被封禁：'+user.ban_reason)
}
export type SessionAccount = BanState & {id:string;uid:number;email:string;nickname:string;verified:number;role:string;notify_email:number;email_placeholder:number}
export async function sessionAccount(db:SqlDatabase, digest:string) {
  if (!digest) return null
  const join = ' FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.digest=? AND expires>?'
  const account = await db.prepare('SELECT users.id,users.uid,email,nickname,verified,role,notify_email,email_placeholder,banned_at,ban_reason'+join+' AND banned_at=0')
    .bind(digest,now()).first<SessionAccount>()
  if (!account) checkBan(await db.prepare('SELECT banned_at,ban_reason'+join+' AND banned_at<>0').bind(digest,now()).first<BanState>())
  return account
}
export function invalid(): never { throw new Problem(400,'invalid_input','请检查填写的内容') }
export function limited(): never { throw new Problem(429,'rate_limited','请求过于频繁，请稍后再试') }
export function unauthorized(): never { throw new Problem(401,'unauthorized','请先登录') }
const hex = (bytes:ArrayBuffer) => Array.from(new Uint8Array(bytes), value=>value.toString(16).padStart(2,'0')).join('')
export const random = (length:number) => hex(crypto.getRandomValues(new Uint8Array(length)).buffer)
const encode = (text:string) => new TextEncoder().encode(text)
export const hash = async (text:string) => hex(await crypto.subtle.digest('SHA-256', encode(text)))
export async function passwordHash(password:string,salt:string) {
  const key = await crypto.subtle.importKey('raw',encode(password),'PBKDF2',false,['deriveBits'])
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:100000,
    salt:Uint8Array.from(salt.match(/../g)!,pair=>parseInt(pair,16))},key,256))
}
export const equal = (left:string,right:string) => crypto.subtle.timingSafeEqual(encode(left),encode(right))
export const cookie = (token:string,age=lifetime) => `glol_session=${token}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`
export async function sessionHash(request:Request) {
  const token = request.headers.get('Cookie')?.match(/(?:^|;\s*)glol_session=([a-f0-9]{64})(?:;|$)/)?.[1]
  return token ? hash(token) : ''
}
export async function limit(db:SqlDatabase,key:string,max:number,seconds:number) {
  const time=now()
  const result=await db.prepare(`INSERT INTO rate_limits VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET
    hits=CASE WHEN rate_limits.until<=? THEN 1 ELSE rate_limits.hits+1 END, until=CASE WHEN rate_limits.until<=? THEN excluded.until ELSE rate_limits.until END
    WHERE rate_limits.until<=? OR rate_limits.hits<?`).bind(key,time+seconds,time,time,time,max).run()
  if (!result.meta.changes) limited()
}
/** 发码/发起类动作按客户端 IP 限流；没有可信 IP 时进全局共享桶（阈值放大），不跳过。 */
export const limitIp=(db:SqlDatabase,scope:string,ip:string|null,max:number,seconds:number)=>
  limit(db,`${scope}:${ipBucket(ip)}`,ipMax(ip,max),seconds)
/** 尝试类动作（登录、填验证码）按 IP 限流；没有可信 IP 时按目标邮箱/账号计数，阈值不变。 */
export const limitTarget=async(db:SqlDatabase,scope:string,ip:string|null,target:string,max:number,seconds:number)=>
  limit(db,`${scope}:${await targetBucket(ip,target)}`,max,seconds)
const MAIL_PER_IP_HOUR=10
export async function reserveMail(db:SqlDatabase,email:string,ip:string|null) {
  // 第三方专用账号的占位邮箱（*@social.invalid）收不到信：找回密码/重发验证码一律拒绝，不去打 Resend
  if(/@social\.invalid$/i.test(email)) throw new Problem(400,'no_email','该账号还没有绑定邮箱，请用第三方登录后在「我的账号」里绑定')
  const time=now()
  const [,result]=await db.batch([db.prepare('DELETE FROM mail_events WHERE sent<=?').bind(time-3600),
    db.prepare(`INSERT INTO mail_events SELECT ?,?,? WHERE NOT EXISTS
      (SELECT 1 FROM mail_events WHERE email=? AND sent>?) AND
      (SELECT COUNT(*) FROM mail_events WHERE ip=?)<?`).bind(ipBucket(ip),email,time,email,time-60,ipBucket(ip),ipMax(ip,MAIL_PER_IP_HOUR))])
  if (!result.meta.changes) limited()
}
export function newCode() {
  let value:number
  do { value=crypto.getRandomValues(new Uint32Array(1))[0] } while(value>=4294000000)
  return String(value%1000000).padStart(6,'0')
}
export async function deliver(env:Env,email:string,purpose:string,code:string) {
  if (env.EMAIL_DEV_LOG==='1') { console.log(`DEV_EMAIL ${email} ${purpose} ${code}`); return }
  const action=purpose==='reset'?'重置密码':'验证邮箱'
  // Code goes in the subject so users can read it from the inbox/notification without opening the mail (IDOK-1154).
  await sendMail(env,email,`验证码 ${code}（${action}）`,`${action}的验证码：${code}，10 分钟内有效。如果不是本人操作，请忽略。`)
}
export async function sendMail(env:Env,email:string,subject:string,message:string){
  if(env.EMAIL_DEV_LOG==='1'){console.log(`DEV_NOTIFICATION ${subject}`);return}
  if (!env.RESEND_API_KEY || !(await fetch('https://api.resend.com/emails',{method:'POST',
    headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},
    body:JSON.stringify({from:'网上桂林 <noreply@mail.idoknow.top>',to:[email],subject:`网上桂林 · ${subject}`,
      text:message})})).ok)
    throw new Problem(503,'mail_unavailable','邮件暂时未能发送，请稍后重试')
}
