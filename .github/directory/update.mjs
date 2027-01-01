import fs from 'node:fs'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('../../',import.meta.url)))
const read=f=>fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'')
const json=f=>JSON.parse(read(f))
const url='https://yz.chsi.com.cn/zsml/', fixture=process.argv.includes('--fixture')
const schools=json('.github/directory/schools.json')
const stateFile='.github/directory/state.json'
const state=fs.existsSync(stateFile)?json(stateFile):{year:2027,missing:{},archive:{},checks:{}}
const date=new Date(Date.now()+28800000).toISOString().slice(0,10)
const mode=process.argv[2]||'daily'
assert(['daily','full','pilot'].includes(mode))
const original=read('index.html'), sw=read('sw.js')
const match=original.match(/const data=(\[.*?\]),\$=id=>/)
assert(match,'Unexpected HTML layout')
const old=JSON.parse(match[1]), key=r=>r.name+r.code
assert.equal(schools.length,116)
const names={'第二军医大学':'海军军医大学','第四军医大学':'空军军医大学','国防科学技术大学':'国防科技大学'}
const norm=s=>s.trim().replaceAll('(','（').replaceAll(')','）')
let next=0
async function request(path,params){
 await wait(Math.max(0,next-Date.now()))
 const res=await fetch(url+path,{method:params?'POST':'GET',body:params?new URLSearchParams({...params,start:'0'}):undefined,signal:AbortSignal.timeout(30000),redirect:'error'})
 next=Date.now()+3200
 if(!res.ok)throw Error(path+' HTTP '+res.status)
 return res
}
async function ask(route,params){
 const res=await request('rs/'+route+'.do',params)
 const obj=await res.json()
 if(obj.flag!==true)throw Error(route+' 查询失败，停止本次更新')
 const m=obj.msg
 assert(Array.isArray(m.list)&&Number.isInteger(m.totalCount)&&m.totalCount>=m.list.length,'Invalid list '+route)
 assert(m.list.length===Math.min(10,m.totalCount),route+' incomplete')
 return m
}
async function year(){
 const value=(await (await request('')).text()).match(/curYear:\s*["'](\d{4})["']/)?.[1]
 assert(value,'研招网未返回目录年份')
 return Number(value)
}
const current=fixture?state.year:await year()
assert(current>=state.year&&current<=2028,'请复核新目录年份')
const switched=current!==state.year
const batch=Math.floor(Date.parse(date)/86400000)%7
const selectedSchools=schools.filter(([name],i)=>mode==='full'||switched||(mode==='pilot'?['福建理工大学','北京大学'].includes(name):i%7===batch))
const clean=s=>{assert(typeof s==='string'&&s.trim()&&s.length<320&&!/[<>\u0000-\u001f]/.test(s),'Unexpected field');return s}
async function programs(name){
 if(fixture)return json('../yzdata/m'+name+'.json')
 const target=names[name]||name
 const units=await ask('dws',{dwmc:target.replaceAll('（','(').replaceAll('）',')')})
 const unit=units.list.find(u=>norm(u.dwmc)===target)
 assert(unit&&/^\d{5}$/.test(unit.dwdm),'招生单位未匹配 '+name)
 const programs=[]
 for(const subject of ['0814','0859']){
  const m=await ask('dwzys',{dwdm:unit.dwdm,dwmc:unit.dwmc,schId:unit.schId,sign:unit.sign,yjxkdm:subject,mldm:'08'})
  assert(m.totalCount===m.list.length,'专业目录分页，保留旧版 '+name)
  for(const r of m.list){
   assert(r.dwdm===unit.dwdm&&r.zydm.startsWith(subject),'单位或专业不一致')
   if(/^(0814[A-Z0-9]{2}|08590[0156])$/.test(r.zydm))programs.push(r)
  }
 }
 return programs
}
async function details(name,p){
 if(fixture)return json('../yzdata/d'+name+p.zydm+'.json')
 const m=await ask('yjfxs',{dwdm:p.dwdm,zydm:p.zydm,zymc:p.zymc})
 const list=m.list.map(x=>{
  assert(x.dwdm===p.dwdm&&x.zydm===p.zydm&&norm(x.dwmc)===(names[name]||name))
  assert(['1','2'].includes(x.xxfs))
  const exams=x.kskmz.map(set=>[1,2,3,4].map(i=>{
   const part=set['km'+i+'Vo']
   return clean(part.kskmdm)+clean(part.kskmmc)
  }).join('/'))
  assert(exams.length)
  for(const k of ['ksfsmc','yxsmc','yjfxdm','yjfxmc','nzsrsstr'])clean(x[k])
  return {...x,exams}
 })
 assert(list.length,'方向为空，保留旧版 '+name+p.zydm)
 return {list,total:m.totalCount}
}
const compact=s=>s.replace('101思想政治理论/','').replace('201英语（一）','英一').replace('204英语（二）','英二').replace('301数学（一）','数一').replace('302数学（二）','数二')
const exam=x=>[x.exams].flat().join(' 或 ')
const uniq=a=>[...new Set(a)]
function convert(s,p,{list,total},prev){
 const [name,tier,area]=s,major=clean(p.zymc),code=p.zydm
 const zone=/内蒙古|广西|海南|贵州|云南|西藏|甘肃|青海|宁夏|新疆/.test(area)?'B区':'A区'
 const r=prev?{...prev}:{name,code,area,tier:tier==='本校'?'福建理工':tier,kind:code.startsWith('0814')?'学硕':'专硕',zone,national:zone==='A区'?264:254,urls:[url+'dw.do'],portal:url+'dw.do',portalName:'硕士专业目录',source:'有校方资料',added:true}
 if(switched&&prev){
  r.previousPlan=prev.open27
  delete r.total27;delete r.recommended27
 }
 const main=list.filter(x=>x.ksfsmc==='统考'&&x.xxfs==='1')
 const pool=main.length?main:list.filter(x=>x.ksfsmc==='统考')
 const depts=uniq(pool.map(x=>x.yxsmc))
 const before=prev?.scope27?.split(' · ')[0]
 const dept=depts.find(d=>d===before)||depts.find(d=>d.includes('土木'))||depts[0]
 const selected=pool.filter(x=>x.yxsmc===dept)
 const plans=uniq(selected.map(x=>x.nzsrsstr))
 const focus=selected.find(x=>x.yjfxmc.endsWith('土木方向'))||selected.find(x=>x.yjfxmc==='结构工程')||selected.find(x=>/结构|土木工程|建筑与土木|土木方向|岩土/.test(x.yjfxmc))||selected[0]
 assert(focus,'无统考方向 '+name+code)
 let n
 if(plans.length===1&&/^专业：\d+\(不含推免\)$/.test(plans[0]))n=Number(plans[0].match(/\d+/)[0])
 if(total===list.length&&plans.every(s=>/^研究方向：\d+\(不含推免\)$/.test(s))&&uniq(selected.map(x=>x.yjfxdm)).length===selected.length)n=selected.reduce((v,x)=>v+Number(x.nzsrsstr.match(/\d+/)[0]),0)
 const number=focus.nzsrsstr.match(/^研究方向：(\d+)\(不含推免\)/)
 assert(n!=null||number,'名额口径有变化 '+name+code)
 r.open27=n??(number[1]+'（'+focus.yjfxdm+'方向）')
 if(prev&&(prev.open27!==r.open27||dept!==before)){delete r.total27;delete r.recommended27}
 r.major=major;r.unitCode=p.dwdm
 r.scope27=dept+' · '+(main.length?'全日制统考':'非全日制统考')+(n==null?' · 单方向':plans[0].startsWith('研究方向')?' · 方向合计':' · 专业计划')
 if(code==='085900'&&!selected.some(x=>/结构|建筑与土木|土木方向|土木工程|岩土|隧道|桥梁|智能建造/.test(x.yjfxmc)))r.scope27+=' · 须核土木方向'
 if(r.open27===0)r.scope27+=' · 目录标注0人'
 if(!prev)r.note=dept
 r.exam=current+' · '+compact([focus.exams].flat().find(s=>s.includes('英语'))||[focus.exams].flat()[0])+(uniq(selected.map(exam)).length>1?'（'+focus.yjfxdm+'方向）':'')
 r.directory27=list.map(x=>[x.yxsmc,x.xxfs==='1'?'全日制':'非全日制',x.ksfsmc,x.yjfxdm+x.yjfxmc,x.nzsrsstr,exam(x)].join(' · ')).join('\n')
 r.coverage27=list.length<total?'列出前 '+list.length+' 条，共 '+total+' 条，其他方向请查研招网':'已列出 '+total+' 条'
 r.verified=date
 delete r.pending
 return r
}
const nextRows=new Map(old.map(r=>[key(r),r]))
let missing=0,added=0,updated=0
for(const school of selectedSchools){
 const name=school[0]
 console.log('核对 '+name)
 const majors=await programs(name)
 assert.equal(uniq(majors.map(p=>p.zydm)).length,majors.length)
 for(const p of majors){
  const id=name+p.zydm, prior=nextRows.get(id)
  const row=convert(school,p,await details(name,p),prior||state.archive[id])
  if(!prior)added++
  else if(prior.directory27!==row.directory27||prior.open27!==row.open27)updated++
  nextRows.set(id,row)
  delete state.missing[id];delete state.archive[id]
 }
 for(const prev of old.filter(r=>r.name===name&&!majors.some(p=>p.zydm===r.code))){
  missing++
  const id=key(prev)
  if(switched||(state.missing[id]&&state.missing[id]!==date)){
   state.archive[id]=prev;nextRows.delete(id)
  }else{
   state.missing[id]=date
   nextRows.set(id,{...prev,pending:'本次目录未找到，待下次确认'})
  }
 }
 state.checks[name]=date
}
const rows=[...nextRows.values()]
for(const row of rows)row.verified??='2026-12-27'
const size=old.filter(r=>selectedSchools.some(s=>s[0]===r.name)).length
assert(missing<=Math.max(2,Math.floor(size*(switched?0.25:0.12))),'异常减少，保留原数据')
assert(rows.length>180&&rows.length<420&&new Set(rows.map(r=>r.name)).size>=60)
assert(rows.every(r=>r.unitCode&&r.exam&&r.open27!=null&&r.directory27&&r.directory27.length<35000))
assert(!rows.some(r=>r.directory27.includes('undefined')))
if(!fixture)assert.equal(await year(),current)
state.year=current
const summary=date+' · 核查 '+selectedSchools.length+' 所，新增 '+added+' 项，变更 '+updated+' 项，目录未见 '+missing+' 项'
console.log(summary)
if(fixture){
 console.log('历史数据回放通过',rows.length)
 if(!switched)assert.equal(updated,0)
 process.exit(0)
}
let html=original.replace(match[0],()=> 'const data='+JSON.stringify(rows).replaceAll('<','\\u003c')+',$=id=>')
if(!html.includes("verified:'目录核对日期'")){
 html=html.replace("unitCode:'招生单位代码'", "verified:'目录核对日期',pending:'目录状态',unitCode:'招生单位代码'")
 .replace("(r.status?'<strong>'+esc(r.status)","(r.pending||r.status?'<strong>'+esc(r.pending||r.status)")
 .replace('2026 年 12 月 27 日按招生单位和专业代码核对 2027 研招网硕士专业目录。','<b id="lastCheck"></b></p><p>按招生单位分批核对研招网硕士专业目录。各专业核对日期见详情，复试线与拟录取由校方另行公布。')
 .replace("esc(r.coverage27)+'。专业", "esc(r.coverage27)+' · 核对于 '+esc(r.verified||'2026-12-27')+'。专业")
 .replace('<button id="coverage">核查进度','<button id="coverage">核查进度')
}
html=html.replace(/<b id="lastCheck">[^<]*<\/b>/,()=>'<b id="lastCheck">'+summary+'</b>')
if(switched){
 html=html.replaceAll('2027 研招网','2028 研招网').replace('2027 方向与计划','2028 方向与计划')
 .replaceAll('27 统考计划','28 统考计划').replace("scope27:'27 ","scope27:'28 ").replace("coverage27:'27 ","coverage27:'28 ").replace("directory27:'27 ","directory27:'28 ")
 .replace("total27:'27 总计划'","previousPlan:'27 统考计划',total27:'28 总计划'").replace("recommended27:'27 ","recommended27:'28 ")
 .replace('27、26 分别为 2027、2026 入学','28、27、26 分别为 2028、2027、2026 入学')
 .replace('2027 初试信息需对照 2028 目录重新核查','初试以 2028 年校方目录为准，历史备注仅供参考')
}
const version=original.match(/name="tumu-build" content="([a-f0-9]{16})"/)[1]
assert(sw.includes("revision='"+version+"'"))
assert(html.includes('id="lastCheck">'+summary)&&html.includes('目录核对日期'))
const hash=createHash('sha256').update(html.replace(version,'__BUILD__')).update(sw.replace(version,'__BUILD__'))
for(const f of ['manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png'])hash.update(fs.readFileSync(f))
const rev=hash.digest('hex').slice(0,16)
for(const block of html.matchAll(/<script>([\s\S]+?)<\/script>/g))new Function(block[1])
fs.writeFileSync('index.html',html.replace(version,rev))
fs.writeFileSync('sw.js',sw.replace(version,rev))
fs.writeFileSync(stateFile,JSON.stringify(state,null,2)+'\n')
if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'。共 '+rows.length+' 项。\n')

