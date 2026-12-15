from pathlib import Path
from collections import Counter
from decimal import Decimal
import json, shutil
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
shutil.copytree('fixpunkt-app',dest,dirs_exist_ok=True,ignore=shutil.ignore_patterns('schema.sql'))
(dest/'punkte.json').write_text(json.dumps(points,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
print(f'Fixpunkt-App: {len(points)} Punkte; {duplicates} identische Dubletten; {conflicts} Einträge mit mehrdeutiger Punktnummer')
