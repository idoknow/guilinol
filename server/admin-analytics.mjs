import {firstVisit,isSessionMetric,partitions,sessionSeries,sessionTotals,weighted,membership} from './day-summary.mjs'
import {metrics} from './telemetry.mjs'
import {loopMetrics} from './admin-loop.mjs'

const dimensions={region:'region',city:'city',isp:'isp',device:'device',gpu:'gpu',build:'build',mode:'mode'}
for(const name of ['os','browser','language','referrer'])dimensions[name]=`context->>'${name}'`
// Mainland synthetic probes: which node ran it and which URL it fetched.
dimensions.node="context->>'node'";dimensions.target="fields->>'target'"
const visit="context->>'vid'"
const countSession='count(distinct session)'
const kpis={
  sessions:countSession,visitors:`count(distinct ${visit})`,newVisitors:`count(distinct ${visit}) filter(where ${firstVisit})`,
  returnRate:`count(distinct ${visit}) filter(where NOT (${firstVisit}))::float/nullif(count(distinct ${visit}),0)`,
  errorRate:`count(distinct session) filter(where kind='error')::float/nullif(${countSession},0)`,
  contextLost:"coalesce(sum((fields->>'count')::float) filter(where kind='contextLost'),0)",
  online:`${countSession} filter(where received>=bucket_end-interval '5 minutes')`,
  // Share of probe fetches that failed or timed out (curl status 0, or HTTP >= 400).
  probeFail:"avg(CASE WHEN (fields->>'status')::int BETWEEN 200 AND 399 THEN 0 ELSE 1 END) filter(where kind='probe')",
}
const percentile=(q,expr)=>`percentile_cont(${q}) within group(order by ${expr})`
const duration="(fields->>'total')::float"
kpis.durationAvg=`avg(${duration}) filter(where latest=1 and kind='session')`
kpis.durationP50=percentile(.5,duration)+" filter(where latest=1 and kind='session')"
const aliases={playableP50:'playable.p50',playableP95:'playable.p95',fpsP50:'fps.p50',chunkP95:'chunk.p95'}
const reliability={}
for(const kind of ['failure','retry']){
  for(const category of ['manifest','landmark','chunk']){
    reliability[kind+'.'+category]=`count(*) filter(where kind='${kind}' AND fields->>'category'='${category}')`
  }
}
const global={registrations:['users','created_at'],feedback:['feedback','submitted_at'],api5xxRate:['perf_server','minute']}
const interval={'5m':'5 minutes','1h':'1 hour','1d':'1 day'}
function measurement(name){
  const match=/^(.*)\.(p50|p95)$/.exec(Object.hasOwn(aliases,name)?aliases[name]:Object.hasOwn(metrics,name)?name+'.p50':name)
  if(!match||!Object.hasOwn(metrics,match[1]))return
  const [kind,key,api]=metrics[match[1]]
  // Failed probe fetches report zero timings; keep them out of latency percentiles (see probeFail).
  const ok=kind==='probe'?" AND (fields->>'status')::int BETWEEN 200 AND 399":''
  return {base:match[1],expr:`(fields->>'${key}')::float`,where:`kind='${kind}'`+(api?` AND fields->>'api'='${api}'`:'')+ok,q:match[2]==='p50'?.5:.95}
}
const steps=['manifestReady','landmarkReady','firstChunk','playable','loginOpen','loginSuccess','feedbackOpen','feedbackSuccess']
// 新手漏斗（IDOK-939，docs/telemetry.md「新手漏斗」）：open 为 navigation 事件，其余为 playable 或 funnel 行。
export const playSteps=['open','playable','firstMove','firstBoard','firstJob','firstMissionDone','firstSpend']
const playGroups={all:"'all'",device:'device',referrer:"context->>'referrer'",build:'left(build,7)',os:"context->>'os'",browser:"context->>'browser'"}
async function playFunnel(rows,params,start,end){
  const group=params.get('group')??'all',cohort=params.get('cohort')??'new'
  if(!Object.hasOwn(playGroups,group)||!['new','all'].includes(cohort))return null
  const label=`coalesce(${playGroups[group]},'unknown')`,isNew=cohort==='new'?` AND ${firstVisit}`:''
  // 打开页面的会话为分母；后续步骤只数这些会话，晚到一天以内的行（跨零点、后台补发）也算。
  const counts=await rows(`WITH base AS (SELECT DISTINCT ON (session) session,${label} AS label FROM perf_event
      WHERE received>=$1 AND received<$2 AND kind='navigation'${isNew} ORDER BY session,received),
    hits AS (SELECT DISTINCT session,CASE WHEN kind='funnel' THEN fields->>'step' ELSE kind END AS step FROM perf_event
      WHERE received>=$1 AND received<$2::timestamptz+interval '1 day' AND (kind='playable' OR kind='funnel' AND fields->>'step' = ANY($3)))
    SELECT label,'open' AS step,count(*)::int AS sessions FROM base GROUP BY 1
    UNION ALL SELECT b.label,h.step,count(*)::int FROM base b JOIN hits h USING(session) GROUP BY 1,2`,[new Date(start),new Date(end),playSteps.slice(2)])
  // 留存按访客：区间内首次访问的 vid，在之后第 1 天 / 第 1–7 天（UTC）再次打开页面。只有窗口已结束的访客计入分母。
  const retention=await rows(`WITH c AS (SELECT DISTINCT ON (vid) context->>'vid' AS vid,${label} AS label,(received AT TIME ZONE 'UTC')::date AS d
      FROM perf_event WHERE received>=$1 AND received<$2 AND kind='navigation' AND context ? 'vid' AND ${firstVisit} ORDER BY context->>'vid',received),
    r AS (SELECT DISTINCT context->>'vid' AS vid,(received AT TIME ZONE 'UTC')::date AS d FROM perf_event
      WHERE received>=$1 AND received<$2::timestamptz+interval '8 days' AND kind='navigation' AND context ? 'vid' AND NOT (${firstVisit})),
    ret AS (SELECT c.vid,bool_or(r.d=c.d+1) AS d1,bool_or(r.d BETWEEN c.d+1 AND c.d+7) AS d7 FROM c JOIN r USING(vid) GROUP BY c.vid)
    SELECT c.label,count(*)::int AS visitors,
      count(*) filter(where c.d+2<=$3::date)::int AS d1_eligible,
      count(*) filter(where c.d+2<=$3::date AND ret.d1)::int AS d1,
      count(*) filter(where c.d+8<=$3::date)::int AS d7_eligible,
      count(*) filter(where c.d+8<=$3::date AND ret.d7)::int AS d7
    FROM c LEFT JOIN ret USING(vid) GROUP BY 1`,[new Date(start),new Date(end),new Date(Date.now()).toISOString().slice(0,10)])
  const byLabel=new Map()
  const entry=label=>byLabel.get(label)??byLabel.set(label,{label,steps:Object.fromEntries(playSteps.map(s=>[s,0])),retention:{visitors:0,d1:0,d1Eligible:0,d7:0,d7Eligible:0}}).get(label)
  for(const r of counts)if(playSteps.includes(r.step))entry(r.label).steps[r.step]+=Number(r.sessions)
  for(const r of retention)Object.assign(entry(r.label).retention,{visitors:Number(r.visitors),d1:Number(r.d1),d1Eligible:Number(r.d1_eligible),d7:Number(r.d7),d7Eligible:Number(r.d7_eligible)})
  // 最多 6 组，按打开页面会话数排序，其余合并为 other。
  const sorted=[...byLabel.values()].sort((a,b)=>b.steps.open-a.steps.open||b.retention.visitors-a.retention.visitors||a.label.localeCompare(b.label))
  const groups=sorted.slice(0,6)
  if(sorted.length>6){
    const rest={label:'other',steps:Object.fromEntries(playSteps.map(s=>[s,0])),retention:{visitors:0,d1:0,d1Eligible:0,d7:0,d7Eligible:0}}
    for(const g of sorted.slice(6)){for(const s of playSteps)rest.steps[s]+=g.steps[s];for(const k in rest.retention)rest.retention[k]+=g.retention[k]}
    groups.push(rest)
  }
  const total={label:'all',steps:Object.fromEntries(playSteps.map(s=>[s,0])),retention:{visitors:0,d1:0,d1Eligible:0,d7:0,d7Eligible:0}}
  for(const g of sorted){for(const s of playSteps)total.steps[s]+=g.steps[s];for(const k in total.retention)total.retention[k]+=g.retention[k]}
  const shape=g=>({label:g.label,steps:playSteps.map(step=>({step,sessions:g.steps[step]})),retention:g.retention})
  return {group,cohort,steps:playSteps,total:shape(total),items:group==='all'?[]:groups.map(shape)}
}
const invalid=()=>Response.json({error:{code:'invalid',message:'无效查询参数'}},{status:400})

export async function analytics(pool,path,params){
  const json=data=>Response.json(data,{headers:{'Cache-Control':'private, no-store'}})
  const end=params.has('to')?Date.parse(params.get('to')):Date.now(),start=params.has('from')?Date.parse(params.get('from')):end-86400000
  if(!Number.isFinite(start+end)||start>=end||end-start>90*86400000)return invalid()
  const args=[new Date(start),new Date(end)], range='received >= $1 AND received < $2'
  const rows=async(sql,values=args)=>(await pool.query(sql,values)).rows
  if(path==='admin/live'){
    const [people,server]=await Promise.all([
      rows(`WITH latest AS (SELECT DISTINCT ON(session) mode,region FROM perf_event
        WHERE received>=now()-interval '5 minutes' AND kind<>'probe' ORDER BY session,received DESC,batch_position DESC)
        SELECT mode,region,grouping(mode,region) AS level,count(*) AS n FROM latest GROUP BY GROUPING SETS ((),(mode),(region))`,[]),
      rows(`SELECT minute,sample,errors5xx FROM perf_server WHERE minute>=date_trunc('minute',now())-interval '1 minute' ORDER BY minute DESC LIMIT 1`,[]),
    ])
    return json({online:people.find(r=>r.level===3).n,modes:people.filter(r=>r.level===1),regions:people.filter(r=>r.level===2),server:server[0]??null})
  }
  if(path==='admin/errors')return json(await rows(`SELECT fields->>'errorKind' AS kind,fields->>'signature' AS signature,build,
    sum((fields->>'count')::int) AS count,count(distinct session) AS sessions,min(received) AS first,max(received) AS last
    FROM perf_event WHERE ${range} AND kind='error' AND fields ? 'signature' GROUP BY 1,2,3 ORDER BY count DESC LIMIT 50`))
  if(path==='admin/funnel'&&params.get('view')==='loop'){
    const data=await loopMetrics(rows,params,start,end)
    return data?json(data):invalid()
  }
  if(path==='admin/funnel'&&params.get('view')==='play'){
    const data=await playFunnel(rows,params,start,end)
    return data?json(data):invalid()
  }
  if(path==='admin/funnel'){
    const counts=await rows(`SELECT coalesce(fields->>'step',kind) step,count(distinct session) AS sessions FROM perf_event
      WHERE ${range} AND kind IN ('funnel','playable') GROUP BY 1`)
    return json(steps.map(step=>({step,sessions:counts.find(r=>r.step===step)?.sessions??0})))
  }
  const name=params.get('metric')??'fps.p50',m=measurement(name)
  const primary=m&&['fps','chunk','playable'].includes(m.base)
  if(path==='admin/breakdown'){
    const dim=params.get('dim')??'device'
    if(!Object.hasOwn(dimensions,dim)||!m)return invalid()
    const part=primary && ['device','region'].includes(dim) && await partitions(pool,start,end)
    if(part){
      const [stats,members]=await Promise.all([weighted(pool,part,m.base,{group:dim}),membership(pool,part,m.base,dim)])
      return json(stats.map(({label,p50,p95,samples})=>({label,p50,p95,samples,sessions:members.get(label)})).sort((a,b)=>b.samples-a.samples||a.label.localeCompare(b.label)))
    }
    return json(await rows(`SELECT coalesce(${dimensions[dim]},'unknown') label,count(*) samples,${countSession} sessions,
      ${percentile(.5,m.expr)} p50,${percentile(.95,m.expr)} p95 FROM perf_event
      WHERE ${range} AND ${m.where} AND ${m.expr} IS NOT NULL GROUP BY 1 ORDER BY samples DESC,label`))
  }

  const overview=path==='admin/overview',group=params.get('group'),bucket=params.get('bucket')??'1h'
  if(!Object.hasOwn(interval,bucket)||group&&!['device','region','node'].includes(group))return invalid()
  const names=overview?[...Object.keys(kpis).filter(k=>k!=='probeFail'),...Object.keys(aliases),...Object.keys(global)]:[name]
  if(!overview&&!m&&!Object.hasOwn(kpis,name)&&!Object.hasOwn(reliability,name)&&!Object.hasOwn(global,name))return invalid()
  const values=overview?[new Date(start-(end-start)),args[1],args[0]]:args
  const time=col=>overview?`CASE WHEN ${col}<$3 THEN $1::timestamptz ELSE $3::timestamptz END`:`date_bin(interval '${interval[bucket]}',${col},'2000-01-01 UTC')`
  const result=[]
  const eventNames=names.filter(key=>!Object.hasOwn(global,key))
  if(!overview && group!=='node' && (bucket==='1d'||bucket==='1h')){
    const part=await partitions(pool,start,end,{preferHour:bucket==='1h'})
    if(part && (bucket==='1d'||part.grain==='hour')){
      if(primary){
        const data=await weighted(pool,part,m.base,{series:true,group,bucket})
        const totals=new Map()
        for(const row of data)totals.set(row.label,(totals.get(row.label)??0)+row.samples)
        const top=[...totals.keys()].sort((a,b)=>totals.get(b)-totals.get(a)||String(a).localeCompare(String(b))).slice(0,6)
        return json(data.filter(r=>top.includes(r.label)).map(r=>({t:r.t,value:m.q===.5?r.p50:r.p95,samples:r.samples,...(group?{group:r.label}:{})})))
      }
      if(isSessionMetric(name)){
        return json(await sessionSeries(pool,part,name,{bucket,group}))
      }
    }
  }
  if(overview){
    // Use summary facts even when one comparison period is empty or partially raw, and run both periods concurrently.
    const [current,previous]=await Promise.all([partitions(pool,start,end),partitions(pool,start-(end-start),start)])
    if(current||previous){
      const periods=await Promise.all([[previous,start-(end-start),start],[current,start,end]].map(async([summary,lo,hi])=>{
        const part=summary??{start:new Date(lo),end:new Date(hi),days:[],gaps:[[lo,hi]]}
        const [counts,stats]=await Promise.all([sessionTotals(pool,part),weighted(pool,part,null)])
        return {part,counts,stats}
      }))
      for(const {part,counts,stats} of periods){
        for(const [key,value] of Object.entries(counts))result.push({key,t:part.start,value})
        for(const [key,metric] of Object.entries(aliases)){
          const [base,q]=metric.split('.')
          result.push({key,t:part.start,value:stats.find(r=>r.metric===base)?.[q]??null})
        }
      }
      eventNames.length=0
    }
  }
  const eventTask=(async()=>{
    if(!eventNames.length)return
    const rankings=eventNames.some(k=>k.startsWith('duration'))?',row_number() OVER(PARTITION BY t,label,session,kind ORDER BY received DESC) AS latest':''
    const fields=eventNames.map((key,i)=>{
      const metric=measurement(key)
      return (metric?percentile(metric.q,metric.expr)+` filter(where ${metric.where})`:(kpis[key]??reliability[key]))+` AS "v${i}"`
    })
    const relMatch=!overview&&Object.hasOwn(reliability,name)?name.split('.'):null
    const predicate=!overview&&m?' AND '+m.where+' AND '+m.expr+' IS NOT NULL':!overview&&name.startsWith('duration')?" AND kind='session'":!overview&&name==='probeFail'?" AND kind='probe'":relMatch?` AND kind='${relMatch[0]}' AND fields->>'category'='${relMatch[1]}'`:" AND kind<>'probe'"
    const data=await rows(`WITH events AS (SELECT received,fields,session,kind,context,${time('received')} AS t,
      ${group?`coalesce(${dimensions[group]},'unknown')`:'NULL::text'} AS label FROM perf_event WHERE ${range}${predicate}),
      ranked AS (SELECT *,${overview?'CASE WHEN t=$1 THEN $3::timestamptz ELSE $2::timestamptz END':`least(t+interval '${interval[bucket]}',$2::timestamptz)`} AS bucket_end${rankings} FROM events),
      series AS (SELECT t,label,${fields.join(',')},count(*) AS samples FROM ranked GROUP BY t,label)
      SELECT * FROM series ${group?'WHERE label IN (SELECT label FROM series GROUP BY label ORDER BY sum(samples) DESC,label LIMIT 6)':''} ORDER BY t,label`,values)
    for(const row of data)eventNames.forEach((key,i)=>result.push({key,t:row.t,value:row['v'+i],samples:row.samples,...(group?{group:row.label}:{})}))
  })()
  const globalTasks=names.filter(k=>Object.hasOwn(global,k)).map(async key=>{
    const [table,col]=global[key],server=key==='api5xxRate',stamp=server?col:`to_timestamp(${col})`
    const expr=server?`sum(errors5xx)::float/nullif(sum(requests),0)`:'count(*)'
    const whereRange=server?`${col}>=$1 AND ${col}<$2`:`${col}>=extract(epoch from $1::timestamptz) AND ${col}<extract(epoch from $2::timestamptz)`
    const data=await rows(`SELECT ${time(stamp)} t,${expr} value,${server?'sum(requests)::bigint':'count(*)'} samples FROM ${table}
      WHERE ${whereRange} GROUP BY 1 ORDER BY 1`,values)
    return data.map(row=>({...row,key,...(group?{group:'unknown'}:{})}))
  })
  const [,globalGroups]=await Promise.all([eventTask,Promise.all(globalTasks)])
  for(const items of globalGroups)result.push(...items)
  if(!overview)return json(result.map(({key,...row})=>row))
  if(end-start<300000){
    for(const hi of [start,end]){
      const [row]=await rows("SELECT count(distinct session) AS n FROM perf_event WHERE received >= $1 AND received < $2 AND kind<>'probe'",[new Date(hi-300000),new Date(hi)])
      const item=result.find(r=>r.key==='online'&&+r.t===hi-(end-start))
      if(item)item.value=row.n
      else result.push({key:'online',t:new Date(hi-(end-start)),value:row.n})
    }
  }
  return json(Object.fromEntries(names.map(key=>{
    const items=result.filter(r=>r.key===key),fallback=['online','sessions','visitors','newVisitors','contextLost','registrations','feedback'].includes(key)?0:null
    return [key,{current:items.find(r=>+r.t===start)?.value??fallback,previous:items.find(r=>+r.t<start)?.value??fallback}]
  })))
}
