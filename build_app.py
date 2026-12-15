from pathlib import Path
import json, shutil
import xml.etree.ElementTree as ET
ns={'k':'http://www.opengis.net/kml/2.2'}
dest=Path('site/app')
shutil.copytree('fixpunkt-app',dest,dirs_exist_ok=True,ignore=shutil.ignore_patterns('schema.sql'))
points=[]
seen=set()
for file in sorted(Path('site/kml').rglob('*.kml')):
    gemeinde=file.stem
    for p in ET.parse(file).findall('.//k:Placemark',ns):
        d={x.attrib['name']:x.findtext('k:value','',ns) for x in p.findall('k:ExtendedData/k:Data',ns)}
        lon,lat=map(float,p.findtext('k:Point/k:coordinates',namespaces=ns).split(',')[:2])
        number=d['Punktnummer']
        key=(gemeinde,number)
        if key in seen:
            raise ValueError(f'Doppelte Punktnummer in Gemeinde: {key}')
        seen.add(key)
        points.append(dict(gemeinde=gemeinde,nummer=number,e=d['E (LV95)'],n=d['N (LV95)'],h=None if d['Höhe']=='Nicht vorhanden' else d['Höhe'],code=d['Code'],lat=lat,lon=lon))
(dest/'punkte.json').write_text(json.dumps(points,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
print(f'Fixpunkt-App: {len(points)} Punkte')
