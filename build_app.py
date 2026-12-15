from pathlib import Path
from collections import Counter, defaultdict
from decimal import Decimal
import json, shutil, hashlib
import xml.etree.ElementTree as ET
ns={'k':'http://www.opengis.net/kml/2.2'}
dest=Path('site/app')
points=[]
seen=set()
duplicates=0
def canonical(value):
    return str(Decimal(value).normalize()) if value else ''
for file in sorted(Path('site/kml').rglob('*.kml')):
    gemeinde=file.stem
    for p in ET.parse(file).findall('.//k:Placemark',ns):
        d={x.attrib['name']:x.findtext('k:value','',ns) for x in p.findall('k:ExtendedData/k:Data',ns)}
        lon,lat=map(float,p.findtext('k:Point/k:coordinates',namespaces=ns).split(',')[:2])
        number=d['Punktnummer']
        h=None if d['Höhe']=='Nicht vorhanden' else d['Höhe']
        key=(gemeinde,number,canonical(d['E (LV95)']),canonical(d['N (LV95)']),canonical(h),d['Code'])
        if key in seen:
            duplicates+=1
            continue
        seen.add(key)
        points.append(dict(gemeinde=gemeinde,nummer=number,e=d['E (LV95)'],n=d['N (LV95)'],h=h,code=d['Code'],lat=lat,lon=lon))
counts=Counter((p['gemeinde'],p['nummer']) for p in points)
conflicts=0
for p in points:
    if counts[(p['gemeinde'],p['nummer'])]>1:
        p['duplicate']=True
        conflicts+=1
if not points:
    raise ValueError('Keine Fixpunkte gefunden')
shutil.copytree('fixpunkt-app',dest,dirs_exist_ok=True,ignore=shutil.ignore_patterns('*.sql'))
groups=defaultdict(list)
for p in points:
    groups[p['gemeinde']].append(p)
folder=dest/'gemeinden'
folder.mkdir(exist_ok=True)
manifest=[]
for i,(name,group) in enumerate(sorted(groups.items())):
    payload=json.dumps(group,ensure_ascii=False,separators=(',',':'))
    digest=hashlib.sha256(payload.encode('utf-8')).hexdigest()[:16]
    filename=f'gemeinden/{i:03d}-{digest}.json'
    (dest/filename).write_text(payload,encoding='utf-8')
    manifest.append(dict(name=name,path=filename,count=len(group),bounds=[min(p['lat'] for p in group),min(p['lon'] for p in group),max(p['lat'] for p in group),max(p['lon'] for p in group)]))
(dest/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
# Compact search index, requested only when searching a point number.
(dest/'suche.json').write_text(json.dumps([[p['nummer'],p['gemeinde']] for p in points],ensure_ascii=False,separators=(',',':')),encoding='utf-8')
print(f'Fixpunkt-App: {len(points)} Punkte; {duplicates} identische Dubletten; {conflicts} Einträge mit mehrdeutiger Punktnummer')

# Fingerprinted JavaScript: HTML and export logic always belong to the same release.
import re
script=dest/'app.js'
fingerprint=hashlib.sha256(script.read_bytes()).hexdigest()[:16]
asset=f'app-{fingerprint}.js'
shutil.copyfile(script,dest/asset)
index=dest/'index.html'
html=index.read_text(encoding='utf-8')
html,n=re.subn(r'src="app\.js(?:\?v=[^"]*)?"',f'src="{asset}"',html)
if n != 1:
    raise ValueError('App script reference not found or ambiguous')
html=html.replace('Feldkontrolle</small>','LV95 · V12</small>')
config=dest/'config.js'
config_asset='config-'+hashlib.sha256(config.read_bytes()).hexdigest()[:16]+'.js'
shutil.copyfile(config,dest/config_asset)
html=html.replace('src="config.js"',f'src="{config_asset}"')
index.write_text(html,encoding='utf-8')
(dest/'gemeinsam.html').write_text(html,encoding='utf-8')
(dest/'karte.html').write_text(html,encoding='utf-8')
(dest/'lv95.html').write_text(html,encoding='utf-8')
# A new entry URL bypasses previously cached HTML; local browser data stays on the same origin.
(dest/'start.html').write_text(html,encoding='utf-8')
print(f'App entry: start.html; asset: {asset}')
