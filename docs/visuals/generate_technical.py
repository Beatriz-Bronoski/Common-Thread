"""Generate an editable SVG technical architecture (standard library only)."""
from pathlib import Path
from html import escape
import base64
P=Path(__file__).resolve().parent
parts=['''<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="2200" height="1580" viewBox="0 0 2200 1580"><defs><marker id="arrow" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto-start-reverse"><path d="M0,0 L9,4.5 L0,9" fill="#263747"/></marker></defs><rect width="2200" height="1580" fill="white"/><g font-family="Arial, Helvetica, sans-serif" fill="#172735">''']
def text(x,y,s,n=23,b=False,c='#172735'):
 parts.append(f'<text x="{x}" y="{y}" font-size="{n}" font-weight="{700 if b else 400}" fill="{c}">{escape(s)}</text>')
def rect(x,y,w,h,fill='white',dash=False):parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{fill}" stroke="#263747" stroke-width="2"'+(' stroke-dasharray="10 7"' if dash else '')+'/>')
def block(x,y,w,h,title,body):
 rect(x,y,w,h);rect(x,y,w,48,'#edf1f5');text(x+16,y+33,title,24,True)
 for i,line in enumerate(body):text(x+16,y+83+i*33,line,21)
def edge(points,label=None,lx=0,ly=0,both=False,dash=False):
 parts.append(f'<polyline points="'+ ' '.join(f'{x},{y}' for x,y in points)+f'" fill="none" stroke="#263747" stroke-width="2" marker-end="url(#arrow)"'+(' marker-start="url(#arrow)"' if both else '')+(' stroke-dasharray="7 5"' if dash else '')+'/>')
 if label:
  for i,l in enumerate(label.split('\n')):text(lx,ly+i*25,l,18)
def logo(name,x,y,w,h):
 data=base64.b64encode((P/'logos'/f'{name}.svg').read_bytes()).decode()
 parts.append(f'<image x="{x}" y="{y}" width="{w}" height="{h}" preserveAspectRatio="xMinYMid meet" xlink:href="data:image/svg+xml;base64,{data}"/>')
def provider(y,name,title,body):
 rect(1660,y,480,200)
 if name=='supabase':logo(name,1680,y+15,35,40);text(1730,y+46,'Supabase',29,True)
 else:logo(name,1680,y+15,155,40)
 text(1680,y+91,title,24,True)
 for i,s in enumerate(body):text(1680,y+130+30*i,s,21)
text(40,55,'COMMONTHREAD — SYSTEM ARCHITECTURE',36,True)
text(40,95,'Implemented components, protocols and data flow | Assol Abasova: A1 + reporting integration | Beatriz Bronoski: A2',22)
text(40,155,'CLIENT DEVICES',20,True);text(480,155,'RENDER · SINGLE DOCKER SERVICE',20,True);text(1660,155,'EXTERNAL SERVICES',20,True)
rect(20,250,370,810,'#fafafa',True);rect(480,250,990,1180,'#fafafa',True)
text(500,278,'Python FastAPI + Node relay + Vite static assets',21,True)
block(40,310,330,185,'Host browser',['React / TypeScript UI','Google sign-in','Microphone consent','24 kHz mono PCM16'])
block(40,600,330,180,'Attendee browser',['Email + room code / QR','Listening language','Captions + headphone audio'])
block(40,890,330,150,'Report interface',['Upload PDF / DOCX / MD / TXT','Preview + Markdown download'])
block(520,310,310,730,'FastAPI / room manager',['HTTP /api/* + static UI','WebSocket endpoints:', '/events · /audio · /listen','','Supabase host auth','Room-specific join tokens','','Per-room state:','participants / speakers','transcript / listeners','','PCM fan-out','caption/event delivery','translation delivery','','Host commands','end / rename / email'])
block(920,310,490,185,'A1 · RecordSession',['WAV recording + turn assembly','Speaker book / best-effort names','Partial and final transcript events'])
block(920,600,490,180,'A2 · Python → Node bridge',['Private stdin/stdout JSON + PCM','One process per room/language','Shared translated-audio stream'])
block(920,890,490,150,'P2 · Intelligence / reports',['Final transcript + template sections','Fact extraction → writer → verifier'])
provider(310,'meta','Muse Voice Transcribe',['Streaming speech transcription','Voice labels / turn events'])
provider(600,'openai','Realtime translation',['Streaming translated speech','PCM audio in / audio out'])
provider(890,'meta','Muse Spark',['Caption translation + final reports','Structured facts / evidence checks'])
for y in [400,690,965]:edge([(370,y),(520,y)],both=True)
text(388,375,'WSS',18);text(388,665,'WSS',18);text(386,940,'HTTPS',18)
edge([(830,400),(920,400)],both=True);text(840,375,'PCM /',15);text(840,423,'events',15)
edge([(830,690),(920,690)],both=True);text(840,665,'PCM /',15);text(840,713,'audio',15)
edge([(830,965),(920,965)],both=True);text(835,934,'session /',15);text(835,991,'reports',15)
edge([(1410,400),(1660,400)],'WSS: audio / turns',1440,380,both=True)
edge([(1410,690),(1660,690)],'WSS: PCM streams',1440,670,both=True)
edge([(1410,965),(1660,965)],'HTTPS: JSON',1470,945,both=True)
# Authentication is separate from room data and AI provider links.
rect(1660,175,480,96);logo('supabase',1680,190,35,40);text(1730,212,'Supabase Auth / Google OAuth',23,True);text(1680,245,'Host sessions / token validation',21)
edge([(205,310),(205,208),(1660,208)],'Host sign-in / redirect',780,195,both=True,dash=True)
edge([(675,310),(675,236),(1628,236),(1628,252),(1660,252)],'Validate host token',1050,229,dash=True)
# Postmeeting persistence and optional email.
block(520,1140,310,220,'Local DATA_DIR',['WAV + finalized session','source_context.json','Custom report previews','','Ephemeral on free Render'])
edge([(675,1040),(675,1140)],'Write files / cache',692,1095)
block(920,1140,490,150,'Supabase persistence adapter',['Standard reports / members / sessions','Private recording upload (attempted)'])
edge([(1165,1040),(1165,1140)],'Finalized standard reports + recording',1178,1088)
# Database cylinder with logo.
parts.append('<path d="M1660 1170 C1660 1130 2140 1130 2140 1170 L2140 1275 C2140 1315 1660 1315 1660 1275 Z" fill="white" stroke="#263747" stroke-width="2"/><ellipse cx="1900" cy="1170" rx="240" ry="26" fill="#edf1f5" stroke="#263747" stroke-width="2"/>')
logo('supabase',1680,1200,34,34);text(1730,1227,'Supabase Postgres + Storage',24,True);text(1680,1267,'RLS · standard reports · private WAV',21)
edge([(1410,1220),(1660,1220)],'HTTPS: persist',1460,1198)
block(920,1350,490,60,'Explicit report-email action',[])
edge([(1165,1290),(1165,1350)])
rect(1660,1350,480,90);logo('resend',1680,1364,130,35);text(1838,1387,'HTTPS email API',22,True);text(1680,1422,'Test sender: account-owner recipient only',20)
edge([(1410,1380),(1660,1380)],'HTTPS: send',1470,1361)
text(40,1140,'CONNECTION KEY',20,True)
edge([(40,1170),(125,1170)]);text(145,1176,'Data / control flow',19)
edge([(40,1210),(125,1210)],both=True);text(145,1216,'Request / response',19)
edge([(40,1250),(125,1250)],dash=True);text(145,1256,'Authentication',19)
text(40,1350,'A1 + P2: Assol Abasova',20,True);text(40,1388,'A2: Beatriz Bronoski',20,True)
text(40,1495,'Provider keys remain server-side. Custom template reports are cached locally; generation never sends email automatically.',21)
text(40,1530,'Live rooms are in memory. Persistence is attempted, not guaranteed. Architecture baseline: b21516d · September 2026.',21)
parts.append('</g></svg>')
(P/'commonthread-architecture-technical.svg').write_text('\n'.join(parts))
print('Created editable technical SVG')
