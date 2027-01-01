"""Scan official notice boards. Only publish per-document counts and score summaries."""
import sys,os,re,io,json,statistics,collections,time,logging,urllib.request,concurrent.futures as cf
from datetime import datetime,timezone,timedelta
from urllib.parse import urlsplit,urljoin,quote,urldefrag
from pathlib import Path
from bs4 import BeautifulSoup
import pypdf
logging.disable(logging.WARNING)
os.chdir(Path(__file__).resolve().parent)
sources=json.loads(Path('sources.json').read_text('utf8'))
now=datetime.now(timezone(timedelta(hours=8)))
stamp=now.date().isoformat()
out=Path('summary.json')
previous=json.loads(out.read_text('utf8')) if out.exists() else {}
mode=sys.argv[1] if len(sys.argv)>1 else 'daily'
def valid(u,root):
 a,b=urlsplit(u),urlsplit(root)
 return a.scheme=='https' and a.hostname==b.hostname and a.netloc==b.netloc and not re.search(r'[<>"\s]|[0-9]{14,}|token=|sessionid|captcha',u,re.I)
class Local(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,req,fp,code,msg,headers,newurl):
  if valid(newurl,req.full_url):return super().redirect_request(req,fp,code,msg,headers,newurl)
  raise ValueError('offsite')
def download(u,root):
 if not valid(u,root):raise ValueError()
 req=urllib.request.Request(quote(u,safe=':/?=&%,+;@!~()_-.'),headers={'User-Agent':'TumuSchoolDirectory/1.0 (public admissions summaries)'})
 with urllib.request.build_opener(Local()).open(req,timeout=45 if ".pdf" in u else 14) as res:
  raw=res.read(18_000_001)
 if len(raw)>18_000_000:raise ValueError()
 if raw.startswith(b'%PDF'):return raw
 try:html=raw.decode('utf8')
 except UnicodeDecodeError:html=raw.decode('gb18030','replace')
 return BeautifulSoup(html,'html.parser')
def links(doc,u):
 if isinstance(doc,bytes):return
 for a in doc.select('a[href]'):
  v=urldefrag(urljoin(u,a['href'].strip()))[0]
  title=re.sub(r'\s+','',a.get('title') or a.get_text())
  if title and valid(v,u) and not re.search(r'登录|个人|申诉|报名|查询系统|申报|打印',title):yield title,v
def notice(t):
 return re.search('拟录取名单|拟录取结果|复试结果公示|复试成绩及拟录取|拟录取公示|拟录取情况|拟录取学生名单',t) and not re.search('博士|本科|硕博|直博|推荐免试|香港|澳门|台湾|推免|夏令营|留学|撤销|更正|取消|补录|调整|专项|港澳|少干|士兵|个人|名单变更|说明|异议',t)
def year(t):
 y=re.search(r'20(2[5-8])\s*年',t)
 return int(y[0][:4]) if y else None
def discover(root):
 pages={};sections=[]
 def parse(u):
  doc=download(u,root)
  if isinstance(doc,bytes) or not doc.select('a[href]'):raise ValueError()
  for t,v in links(doc,u):
   if notice(t) and year(t) and ('硕士' in t or '研究生' in t):pages[v]=year(t)
   elif len(t)<=15 and re.search('招生信息|硕士招生|研究生招生|硕士研究生|通知公告|招生工作',t) and v not in sections and v!=root:sections.append(v)
 parse(root)
 for v in sorted(sections,key=lambda v:('info/' in v,len(v)))[:3]:
  try:time.sleep(1.3);parse(v)
  except Exception:pass
 return dict(list(pages.items())[:6])
def batch(t):
 if '调剂' in t:return '调剂'
 if re.search('一志愿|第一志愿',t):return '一志愿'
 return '未区分志愿'
def table(doc,name,y):
 rows=[]
 for t in doc.select('table'):
  cols={}
  for tr in t.select('tr'):
   a=[re.sub(r'\s+','',c.get_text()) for c in tr.find_all(['td','th'],recursive=False)]
   if any(re.fullmatch('初试(总)?(成绩|分数|分)',s) for s in a):
    cols={k:next((i for i,s in enumerate(a) if re.fullmatch(p,s)),None) for k,p in {'score':'初试(总)?(成绩|分数|分)','code':'(报考|录取|拟录取|复试)?专业(代码|编号|代码及名称)?','result':'(拟)?录取(情况|结果|状态|意见)|备注|是否拟录取|复试结果','mode':'学习(方式|形式)'}.items()}
    continue
   if not cols or any(cols[k] is None for k in ('score','code')):continue
   get=lambda k:a[cols[k]] if cols[k]!=None and cols[k]<len(a) else ''
   if re.search('非全|少干|士兵|骨干|专项|退役|单考|候补|递补|免试|推免|放弃|不录取|不拟录|未录取|不予', ''.join(a)):continue
   if not re.fullmatch('拟录取|是|同意拟录取|录取',get('result')):continue
   if get('mode')!='全日制' and name!='福建理工大学':continue
   code=re.search(r'0814[A-Z0-9]{2}|08590[0156]',get('code'))
   code=code[0] if code else {'土木工程':'081400','土木水利':'085900'}.get(get('code')) if name=='福建理工大学' else None
   if code and re.fullmatch(r'[1-4]\d\d|500',get('score')):rows.append((code,int(get('score'))))
 return rows
def strict_pdf(s,y,t):
 # Accept only a published full-time roster with an unambiguous column sequence.
 head=re.sub(r'\s','',s[:400])
 if not re.search('专业代码专业名称学习方式初试(总)?(成绩|分数)',head):return [],y,batch(t)
 if '公示' not in head and '名单' not in head:return [],y,batch(t)
 result=[]
 for line in s.splitlines():
  if '非全日制' in line or re.search('退役|专项|骨干|少干|士兵|推免|单考|免试|候补|放弃|不录取|未录取|不拟录取',line):continue
  if '全日制' not in line or not re.search(r'\b(?:0814[A-Z0-9]{2}|08590[0156])\b',line):continue
  m=re.search(r'\b(0814[A-Z0-9]{2}|08590[0156])\s+[^\d\s]{2,32}\s+全日制\s+([1-4]\d{2})\b',line)
  if not m:return [],y,batch(t)
  result.append((m[1],int(m[2])))
 return result,y,batch(t)
def pdf(raw,name,fallback=None):
 if not raw.startswith(b'%PDF'):return [],None,''
 doc=pypdf.PdfReader(io.BytesIO(raw))
 if len(doc.pages)>350:raise ValueError()
 s='\n'.join(p.extract_text() for p in doc.pages)
 title=s[:220];y=year(title) or fallback
 if not y and name=='福州大学':y=year(s[:3500])
 if ('推免' in title and '不含推免' not in title) or '推荐免试' in title or '博士' in title:return [],None,''
 if '拟录取' not in title or not y:return [],None,''
 if name not in ('福州大学','南昌大学','重庆大学','海南大学','吉林大学'):return strict_pdf(s,y,title)
 rows=[]
 for line in s.splitlines():
  if (name not in ('重庆大学','海南大学','吉林大学') and not re.search(r'\d{15}',line)) or re.search('非全日制|士兵|少干|退役|骨干|专项|立功|推免|候补|不拟录取',line):continue
  if name=='福州大学':
   line=re.split(r'\d{15}',line)[-1].strip()
   if not re.match('0814|08590[0156]',line):continue
   a=re.search(r'^(08\w{4})\s*.*?0\.4\s+(\d{3})\s+.*?拟录取.*?(校外调剂|校内调剂|否).*?全日制',line)
   if not a:raise ValueError('format')
   rows.append((a[1],int(a[2]),'调剂' if '调剂' in a[3] else '一志愿'))
  elif name in ('重庆大学','海南大学','吉林大学'):
   if '全日制' not in line:continue
   dep={'重庆大学':'土木工程学院','海南大学':'土木建筑工程学院','吉林大学':'建设工程学院'}[name]
   if dep not in line:continue
   if name=='重庆大学' and not re.search(r'无\s+全日制\s+016\s+土木工程学院',line):continue
   code=re.search(r'\b(0814[A-Z0-9]{2}|08590[0156])\b',line)
   if not code:continue
   a=re.search(r'\b([1-4]\d{2})\b',line[code.end():])
   if name=='海南大学':a=re.search(r'全日制\s+(\d{3})\b',line)
   if not a:raise ValueError('changed format')
   rows.append((code[1],int(a[1]),batch(title)))
  elif '工程建设学院' in line:
   a=re.search(r'工程建设学院\s+(0814[A-Z0-9]{2}|08590[0156])\s+.*?全日制\s+(\d{3})\b',line)
   if a:rows.append((a[1],int(a[2]),'未区分志愿'))
 groups=set(r[2] for r in rows)
 if len(groups)!=1:return [],None,''
 return [(c,n) for c,n,_ in rows],y,groups.pop()
def summary(rows):
 by=collections.defaultdict(list)
 for c,n in rows:
  if not 100<=n<=500:raise ValueError()
  by[c].append(n)
 stats={}
 for c,points in by.items():
  n=len(points)
  rec={'n':n}
  if n>=3:
   q=statistics.quantiles(points,method='inclusive')
   rec.update(low=min(points),high=max(points),med=statistics.median(points),mean=round(statistics.mean(points),1),q1=q[0],q3=q[2])
   if n>=10:rec['bins']=[sum(lo<=p<hi for p in points) for lo,hi in zip([0,280,300,320,340,360,380,400],[280,300,320,340,360,380,400,501])]
  stats[c]=rec
 return stats
def scan(name):
 source=sources[name];root=source['root']
 rec=dict(previous.get(name,{}));rec['attempt']=stamp
 try:pages=discover(root);rec['checked']=stamp
 except Exception:
  pages={}
  if source.get('alternate'):
   try:root=source['alternate'];pages=discover(root);rec['checked']=stamp
   except Exception:pages={}
 old={p['url']:p for p in rec.get('documents',[])}
 for u in list(source['seeds'])+list(pages):
  try:
   time.sleep(1.3)
   doc=download(u,source['root'] if u in source['seeds'] else root)
   if isinstance(doc,bytes):rows,y,b=pdf(doc,name,2026 if '484849302AD08BEA9BE67252BDE' in u else pages.get(u))
   else:
    title=doc.title.get_text(strip=True) if doc.title else ''
    if not notice(title) and u not in source['seeds']:
     continue
    y=year(title) or pages.get(u)
    rows=table(doc,name,y);b=batch(title)
    if not rows:
     for t,v in links(doc,u):
      if re.search(r'\.pdf|download\.jsp',v,re.I) and '拟录取' in t:
       raw=download(v,u)
       if isinstance(raw,bytes):
        rows,newyear,b=pdf(raw,name,y)
        y=newyear or y
        if rows:break
   if not y:continue
   stats=summary(rows)
   if u in old and old[u].get('stats') and sum(x['n'] for x in stats.values())<sum(x['n'] for x in old[u]['stats'].values())*.75:continue
   old[u]={'year':y,'url':u,'batch':b,'date':stamp,'stats':stats}
  except Exception:continue
 unique={}
 for entry in old.values():
  ident=json.dumps([entry['stats'],entry['year'],entry['batch']],sort_keys=True) if entry['stats'] and any('med' in x for x in entry['stats'].values()) else entry['url']
  if ident not in unique or '.pdf' in entry['url']:unique[ident]=entry
 rec['documents']=list(unique.values())
 print(name,rec.get('checked')==stamp,sum(len(p['stats']) for p in old.values()),len(old),flush=True)
 return name,rec
chosen=[n for i,n in enumerate(sources) if mode=='full' or (mode=='pilot' and sources[n]['seeds']) or (mode=='daily' and i%7==now.weekday())]
with cf.ThreadPoolExecutor(5) as pool:
 for n,rec in pool.map(scan,chosen):previous[n]=rec
if not previous or not any(r.get('documents') for r in previous.values()):raise ValueError('No usable admissions data')
out.write_text(json.dumps(previous,ensure_ascii=False,sort_keys=True,separators=(',',':'))+'\n','utf8')

