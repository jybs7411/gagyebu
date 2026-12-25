from PIL import Image
import sys
D=sys.argv[1]+'/'
def row(ns,w,H,o):
    a=[Image.open(D+n+'.jpg') for n in ns]; a=[i.resize((w,round(i.height*w/i.width))) for i in a]; a=[i.crop((0,0,w,min(H,i.height))) for i in a]
    W=Image.new('RGB',(len(a)*(w+10),max(i.height for i in a)),'gray'); [W.paste(i,(k*(w+10),0)) for k,i in enumerate(a)]; W.save(D+o,quality=82)
row(['ph-dash','ph-tx','ph-tx2','ph-add','ph-more'],390,1750,'a.jpg'); row(['ph-rep','ph-ana','ph-sav','ph-shop','ph-imp'],390,1500,'b.jpg'); row(['ph-set','ph-set2','ph-dash2','ph-edit'],390,900,'e.jpg'); row(['pc-dash','pc-tx2'],960,1500,'c.jpg'); row(['pc-rep','pc-ana'],960,1500,'d.jpg'); row(['pc-add','pc-set2'],960,700,'f.jpg'); row(['pc-shop','pc-imp'],960,700,'g.jpg')
