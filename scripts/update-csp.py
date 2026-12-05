import re,hashlib,base64,sys
P=sys.argv[1]
s=open(P,encoding='utf-8').read()
def h(t):return base64.b64encode(hashlib.sha256(t.encode('utf-8')).digest()).decode()
scripts=[m.group(1) for m in re.finditer(r'<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>',s,re.S)]
hs=['sha256-'+h(t) for t in scripts]
m=re.search(r'(script-src \'self\')((?: \'sha256-[^\']+\')*)',s)
new=m.group(1)+''.join(f" '{x}'" for x in hs)
s=s[:m.start()]+new+s[m.end():]
open(P,'w',encoding='utf-8').write(s);print('CSP hashes',hs)
