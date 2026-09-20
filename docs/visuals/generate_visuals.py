"""Rebuild judge graphics: python generate_visuals.py (requires Pillow)."""
from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
import math
OUT=Path(__file__).resolve().parent
S=2
BG='#F7F9FA'; INK='#173044'; MUTED='#536777'; BLUE='#00447C'; TEAL='#0B7B9E'; LINE='#CCDCE5'; PALE='#EAF2F7'; WHITE='#FFFFFF'
FONT='/System/Library/Fonts/Helvetica.ttc'
def font(n,bold=False): return ImageFont.truetype(FONT,round(n*S),index=1 if bold else 0)
def start(k,title,subtitle):
 global im,d
 im=Image.new('RGB',(3200,1800),BG);d=ImageDraw.Draw(im)
 text(64,30,'COMMONTHREAD',17,BLUE,True);text(260,32,'Assol Abasova + Beatriz Bronoski',15,MUTED);text(1536,30,k,17,MUTED,anchor='ra')
 text(64,75,title,44,INK,True);text(64,135,subtitle,20,MUTED)
def text(x,y,s,n=19,c=INK,b=False,anchor=None):
 d.text((x*S,y*S),s,font=font(n,b),fill=c,anchor=anchor)
def box(x,y,w,h,fill=WHITE,outline=LINE,r=20):
 d.rounded_rectangle((x*S,y*S,(x+w)*S,(y+h)*S),radius=r*S,fill=fill,outline=outline,width=2)
def lines(x,y,items,n=18,c=MUTED,gap=27):
 for i,s in enumerate(items):text(x,y+i*gap,s,n,c)
def arrow(points,c=TEAL):
 pts=[(x*S,y*S) for x,y in points];d.line(pts,fill=c,width=3*S,joint='curve')
 (x0,y0),(x,y)=points[-2:];a=math.atan2(y-y0,x-x0)
 p=[(x*S,y*S),((x-9*math.cos(a-.5))*S,(y-9*math.sin(a-.5))*S),((x-9*math.cos(a+.5))*S,(y-9*math.sin(a+.5))*S)]
 d.polygon(p,fill=c)
def card(x,y,w,h,tag,title,body,accent=BLUE):
 box(x,y,w,h);text(x+22,y+18,tag,14,accent,True);text(x+22,y+48,title,24,INK,True);lines(x+22,y+89,body)
def save(name,note):
 d.line((64*S,847*S,1536*S,847*S),fill=LINE,width=2)
 text(64,866,note,15,MUTED);text(1536,866,'IMPLEMENTED PROTOTYPE · SEP 2026',14,BLUE,anchor='ra')
 im.save(OUT/(name+'.png'),dpi=(200,200))

start('01 / SYSTEM ARCHITECTURE','One room. Two live audio paths. A shared record.','A browser-based experience connecting room capture, multilingual listening and evidence-linked reports.')
for x,label in [(64,'PEOPLE & DEVICES'),(394,'APPLICATION SERVER'),(744,'AI SERVICES'),(1174,'USER EXPERIENCE')]:text(x,192,label,14,BLUE,True)
card(64,226,285,192,'HOST BROWSER','Capture the room',['Google sign-in','One room microphone','24 kHz mono PCM audio'])
card(64,457,285,171,'ATTENDEE BROWSER','Join & listen',['Email + code or QR link','Choose listening language','Use headphones'])
arrow([(349,318),(394,318)]);arrow([(349,535),(394,535)])
box(394,226,300,494,PALE)
text(416,247,'FASTAPI + NODE',14,BLUE,True);text(416,279,'Meeting engine',27,INK,True)
lines(416,327,['Room-specific access','Audio fan-out + recording','WebSocket delivery'],18)
d.line((416*S,424*S,672*S,424*S),fill=LINE,width=2)
lines(416,445,['A1 · Recording pipeline','A2 · Translation bridge','P2 · Report orchestration'],18,INK,35)
lines(416,590,['Independent room state','One shared translation','stream per room/language'],17)
card(744,226,380,140,'LIVE · CAPTURE / A1','Meta Voice Transcribe',['Speech to captions + voice labels'])
card(744,397,380,140,'LIVE · LISTENING / A2','OpenAI Realtime',['PCM to translated speech'])
card(744,568,380,152,'AFTER MEETING · REPORTS / P2','Muse Spark',['Final transcript to extracted facts','Report writing + evidence checks'])
for y in [296,467,644]:arrow([(694,y),(744,y)]);arrow([(1124,y),(1174,y)])
card(1174,226,362,140,'UNDERSTAND','Live captions',['Text + speaker attribution'])
card(1174,397,362,140,'PARTICIPATE','Translated audio',['Delivered to attendee headphones'])
card(1174,568,362,152,'KEEP THE CONTEXT','Summary & reports',['Decisions, actions, questions','Template preview + downloads'])
box(64,751,1472,70,BLUE,BLUE,14)
text(84,766,'RENDER',14,WHITE,True);text(84,790,'UI + API + WebSockets · one HTTPS origin',16,WHITE)
text(640,766,'SUPABASE',14,WHITE,True);text(640,790,'Google auth · report DB · private audio storage*',16,WHITE)
text(1183,766,'RESEND',14,WHITE,True);text(1183,790,'Explicit email · test sender',16,WHITE)
save('commonthread-architecture','*Standard finalization attempts persistence. Live rooms and custom previews are ephemeral.')

start('02 / MEETING WORKFLOW','From joining the room to keeping the decisions.','A continuous experience before, during and after an in-person conversation.')
w=456;xs=[64,572,1080];ys=[217,516]
steps=[('01  /  ENTER','Choose your role',['Host: sign in with Google.','Attendee: enter email + meeting code','or follow the QR link.']),('02  /  START','Capture one shared room',['Host grants microphone permission','and recording consent. Attendees','choose their listening language.']),('03  /  FOLLOW','Read and hear live',['Meta supplies captions and voice labels.','OpenAI supplies translated speech.','Hosts can correct speaker names.']),('06  /  TAKE AWAY','Preview your own report',['Attach PDF, DOCX, Markdown or TXT.','Generate preview in your language.','Review and download Markdown.']),('05  /  REVIEW','See what was discussed',['Muse Spark prepares the summary,','decisions, action items and questions','with references to the transcript.']),('04  /  END','Preserve the original context',['Stop capture and finalize the transcript.','Keep source JSON + Markdown exports,','even if AI summarization is unavailable.'])]
for i,(tag,title,body) in enumerate(steps):
 x=xs[i%3];y=ys[i//3];card(x,y,w,240,tag,title,body)
arrow([(520,337),(572,337)]);arrow([(1028,337),(1080,337)])
arrow([(1308,457),(1308,516)])
arrow([(1080,636),(1028,636)]);arrow([(572,636),(520,636)])
text(64,786,'OPTIONAL EMAIL',14,TEAL,True);text(240,783,'Separate report-email action. Generating a template preview never sends it automatically.',19,MUTED)
save('commonthread-workflow','Template output preserves section structure, not the original PDF or Word page layout.')

start('03 / REPORT WORKFLOW','A report built from what the room actually said.','Use the finalized meeting as the source; use an uploaded template to choose the report structure.')
box(64,205,338,105,PALE,LINE,16);text(86,224,'USER INPUT',14,BLUE,True);text(86,252,'Template + language',24,INK,True)
box(442,205,1094,105,PALE,LINE,16);text(464,224,'SOURCE OF TRUTH',14,BLUE,True);text(464,252,'Final transcript + participant / session context',24,INK,True)
xs=[64,442,820,1198];w=338
cards=[('01 / TEMPLATE','Read the sections',['PDF · DOCX · Markdown · TXT','Validate file and extract headings.','2 MB max · 1–12 headings']),('02 / MUSE SPARK','Extract the facts',['Read the finalized transcript.','Identify facts with evidence IDs.','Preserve original source context.']),('03 / MUSE SPARK','Write the report',['Fill the requested sections.','Use the selected language.','Mark missing facts not discussed.']),('04 / MUSE SPARK','Check the evidence',['Verify claims against the source.','Attempt repair when needed.','Return verification status.'])]
for x,(tag,title,body) in zip(xs,cards):card(x,385,w,235,tag,title,body)
for x in xs[:-1]:arrow([(x+w,503),(x+378,503)])
arrow([(233,310),(233,385)])
arrow([(611,310),(611,385)])
arrow([(1367,620),(1367,672)])
box(850,672,686,131,BLUE,BLUE);text(874,694,'YOUR PREVIEW IS READY',16,WHITE,True);text(874,730,'Review and download the Markdown.',27,WHITE,True)
box(64,672,750,131);text(87,693,'REVIEW BEFORE SHARING',15,TEAL,True);lines(87,730,['Evidence checks support review; users still check accuracy.','Generating the preview never sends an email.'],18)
save('commonthread-report-flow','Original JSON / Markdown exports remain available separately. No OCR or exact-layout reproduction.')
print('Created three 3200 × 1800 PNGs in',OUT)
