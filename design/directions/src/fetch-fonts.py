# Downloads OFL fonts from Google Fonts (latin, latin-ext, cyrillic) for offline rendering.
import re,urllib.request as u
from pathlib import Path
d=Path(__file__).parent; css=''
UA={'User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36'}
for fam in ['EB+Garamond:ital,wght@0,400..500;1,400','Golos+Text:wght@400..600','Noto+Serif+Display:wght@300..400','Onest:wght@400..600','Spectral:ital,wght@0,200;0,300;1,300','Commissioner:wght@400..600']:
    t=u.urlopen(u.Request('https://fonts.googleapis.com/css2?family='+fam+'&display=block',headers=UA)).read().decode()
    for sub,block in re.findall(r'/\* ([\w-]+) \*/\s*(@font-face \{.*?\})',t,re.S):
        if sub not in('latin','latin-ext','cyrillic'): continue
        url=re.search(r'url\((.*?)\)',block)[1]; n=re.sub(r'\W','',fam.split(':')[0])+'-'+url.split('/')[-1][-24:]
        if not (d/'fonts'/n).exists(): (d/'fonts'/n).write_bytes(u.urlopen(url).read())
        css+=block.replace(url,'fonts/'+n)+'\n'
(d/'fonts.css').write_text(css)
