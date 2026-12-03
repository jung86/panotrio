import sys, struct
from PIL import Image, ImageDraw, ImageFont
S='/tmp/pret/public/static/Pretendard-%s.otf'
src=open('/tmp/fw/base/pano_c3ui.h',encoding='utf-8').read()+open('/tmp/fw/base/pano_remote.h',encoding='utf-8').read()
extra=set(c for c in src if ord(c)>0x7e and ord(c)<=0xffff)
text_chars=sorted(set(chr(c) for c in range(0x20,0x7f))|extra)
num_chars=sorted(set("0123456789.-:%+ –−"))
def vlw(weight,size,chars):
    f=ImageFont.truetype(S%weight,size)
    asc,desc=f.getmetrics()
    glyphs=[];bm=b''
    for ch in chars:
        cp=ord(ch)
        if ch==' ':
            adv=round(f.getlength(' '));glyphs.append((cp,0,0,adv,0,0));continue
        bb=f.getbbox(ch,anchor='ls')
        if not bb or bb[2]<=bb[0]:
            if f.getlength(ch)==0: continue
        x0,y0,x1,y1=bb;w=max(0,x1-x0);h=max(0,y1-y0)
        adv=round(f.getlength(ch))
        if w>255 or adv>255: continue
        img=Image.new('L',(w,h),0)
        ImageDraw.Draw(img).text((-x0,-y0),ch,font=f,fill=255,anchor='ls')
        glyphs.append((cp,h,w,adv,-y0,x0));bm+=img.tobytes()
    hdr=struct.pack('>6I',len(glyphs),11,size,0,asc,desc)
    met=b''.join(struct.pack('>7i',cp,h,w,adv,dy,dx,0) for cp,h,w,adv,dy,dx in glyphs)
    return hdr+met+bm, len(glyphs)
fonts=[('FONT_L','SemiBold',12,text_chars),('FONT_M','SemiBold',14,text_chars),('FONT_T','Bold',16,text_chars),
       ('FONT_N18','Bold',18,num_chars),('FONT_N30','Bold',30,num_chars),('FONT_N40','Bold',40,num_chars),('FONT_N56','Bold',54,num_chars)]
out=['// pano_c3fonts.h - Pretendard 1.3.9 (SIL Open Font License 1.1, (c) Kil Hyung-jin) as M5GFX VLW fonts, only the letters the CoreS3 screen uses.','// Made by tools/fw-cores3/c3fonts_gen.py. Do not edit.','#pragma once','#include <stdint.h>']
tot=0
for name,wt,sz,ch in fonts:
    d,n=vlw(wt,sz,ch);tot+=len(d)
    out.append('// %s: Pretendard %s %dpx, %d glyphs, %d bytes'%(name,wt,sz,n,len(d)))
    out.append('static const uint8_t %s[] = {'%name)
    for i in range(0,len(d),32): out.append(','.join(str(b) for b in d[i:i+32])+',')
    out.append('};')
open(sys.argv[1],'w').write('\n'.join(out)+'\n')
print('total',tot,'chars',len(text_chars),''.join(sorted(extra)))
