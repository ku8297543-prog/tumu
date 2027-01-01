import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('../../',import.meta.url)))
const read=f=>fs.readFileSync(f,'utf8')
const html=read('index.html'),sw=read('sw.js')
const db=JSON.parse(read('.github/admissions/summary.json'))
const sources=JSON.parse(read('.github/admissions/sources.json'))
const date=s=>/^\d{4}-\d\d-\d\d$/.test(s)
let docs=0,records=0
for(const [n,r] of Object.entries(db)){
 assert(sources[n]&&date(r.attempt)&&(!r.checked||date(r.checked)))
 assert(Object.keys(r).every(k=>['checked','attempt','documents'].includes(k)))
 for(const d of r.documents){
  assert(Object.keys(d).every(k=>['date','year','batch','stats','url'].includes(k)))
  const u=new URL(d.url)
  assert(u.protocol==='https:'&&[sources[n].root,sources[n].alternate].filter(Boolean).some(s=>new URL(s).origin===u.origin)&&!u.username&&!u.password&&!/[\s<>"]|\d{15}/.test(d.url))
  assert(date(d.date)&&[2025,2026,2027,2028].includes(d.year)&&['一志愿','调剂','未区分志愿'].includes(d.batch))
  docs++
  for(const [code,v] of Object.entries(d.stats)){
   assert(/^(0814[A-Z0-9]{2}|08590[0156])$/.test(code))
   assert(Number.isInteger(v.n)&&v.n>0&&v.n<5000)
   assert(Object.keys(v).every(k=>['n','low','high','mean','q1','q3','med','bins'].includes(k)))
   if(v.n<3)assert(Object.keys(v).length===1)
   else assert(v.low>=100&&v.low<=v.q1&&v.q1<=v.med&&v.med<=v.q3&&v.q3<=v.high&&v.high<=500&&v.mean>=v.low&&v.mean<=v.high)
   if(v.bins)assert(v.n>=10&&v.bins.length===8&&v.bins.every(x=>Number.isInteger(x)&&x>=0)&&v.bins.reduce((a,b)=>a+b,0)===v.n)
   records++
  }
 }
}
assert(docs&&records&&html.includes('/*START-ADM*/'))
const next=html.replace(/\/\*START-ADM\*\/[\s\S]*?\/\*END-ADM\*\//,()=>'/*START-ADM*/'+JSON.stringify(db).replaceAll('<','\\u003c')+'/*END-ADM*/')
const v=html.match(/name="tumu-build" content="([a-f0-9]{16})"/)[1]
assert(sw.includes("revision='"+v+"'"))
const hash=createHash('sha256').update(next.replace(v,'__BUILD__')).update(sw.replace(v,'__BUILD__'))
for(const f of ['manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png'])hash.update(fs.readFileSync(f))
const rev=hash.digest('hex').slice(0,16)
for(const script of next.matchAll(/<script>([\s\S]*?)<\/script>/g))new Function(script[1])
fs.writeFileSync('index.html',next.replace(v,rev))
fs.writeFileSync('sw.js',sw.replace(v,rev))
console.log('公示',docs,'批次专业统计',records,'PWA',rev)

