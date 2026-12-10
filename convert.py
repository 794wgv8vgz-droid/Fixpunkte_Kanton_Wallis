import csv
import html
import math
from pathlib import Path
from urllib.parse import quote
import xml.etree.ElementTree as ET
from pyproj import Transformer

NS = "http://www.opengis.net/kml/2.2"
ET.register_namespace("", NS)
def add(parent, tag, value=None, **attrs):
    node = ET.SubElement(parent, "{"+NS+"}"+tag, attrs)
    if value is not None:
        node.text = str(value)
    return node

transform = Transformer.from_crs(2056, 4326, always_xy=True)
out = Path("site/kml")
out.mkdir(parents=True, exist_ok=True)
links = []
sources = sorted(set(Path(".").glob("*")) | set(Path("daten").rglob("*")))
for source in sources:
    if not source.is_file() or source.suffix.lower() != ".txt":
        continue
    root = ET.Element("{"+NS+"}kml")
    doc = add(root, "Document")
    add(doc, "name", source.stem)
    colors = {"101":"ffff6633", "102":"ff22aa22", "103":"ff0088ff", "104":"ffcc33aa"}
    for code, color in {**colors, "other":"ff888888"}.items():
        style = add(doc, "Style", id="c"+code)
        icon = add(style, "IconStyle")
        add(icon, "color", color)
        add(icon, "scale", "0.7")
        add(add(icon, "Icon"), "href", "https://maps.google.com/mapfiles/kml/shapes/placemark_circle.png")
        add(add(style,"LabelStyle"),"scale","0")
    count = 0
    raw = source.read_bytes()
    try:
        data = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        data = raw.decode("cp1252")
    for lineno, row in enumerate(csv.reader(data.splitlines()), 1):
        if not row or not any(x.strip() for x in row):
            continue
        try:
            number,e,n,height,code = [x.strip() for x in row]
            x,y = float(e),float(n)
            if not number or not (2400000 <= x <= 2900000 and 1000000 <= y <= 1400000):
                raise ValueError("Ungültige LV95-Koordinaten oder Punktnummer")
            if height and not math.isfinite(float(height)):
                raise ValueError("Ungültige Höhe")
            lon,lat = transform.transform(x,y,errcheck=True)
        except ValueError as exc:
            raise ValueError(f"{source}:{lineno}: {exc}") from exc
        p = add(doc,"Placemark")
        add(p,"name",number)
        add(p,"styleUrl","#c"+(code if code in colors else "other"))
        values = {"Punktnummer":number,"E (LV95)":e,"N (LV95)":n,"Höhe":height or "Nicht vorhanden","Code":code}
        add(p,"description","<table>"+"".join("<tr><th>"+html.escape(k)+"</th><td>"+html.escape(v)+"</td></tr>" for k,v in values.items())+"</table>")
        ext = add(p,"ExtendedData")
        for k,v in values.items():
            add(add(ext,"Data",name=k),"value",v)
        point = add(p,"Point")
        add(point,"altitudeMode","clampToGround")
        add(point,"coordinates",f"{lon:.9f},{lat:.9f}")
        count += 1
    if not count:
        print(f"Leer: {source}")
        continue
    relative = source.relative_to("daten") if source.is_relative_to("daten") else Path(source.name)
    target = out / relative.with_suffix(".kml")
    if target.exists():
        raise ValueError(f"Doppelter KML-Dateiname: {target}")
    target.parent.mkdir(parents=True,exist_ok=True)
    ET.ElementTree(root).write(target,encoding="utf-8",xml_declaration=True)
    links.append((source.stem,quote(target.relative_to("site").as_posix()),count))
    print(f"{source}: {count} Punkte")
rows = "".join(f'<li><a href="{url}">{html.escape(name)}</a> — {n} Punkte <button data-path="{url}">KML-Link kopieren</button></li>' for name,url,n in links)
Path("site/index.html").write_text("""<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fixpunkte Kanton Wallis</title><style>body{font:16px system-ui;max-width:850px;margin:32px auto;padding:16px}li{margin:12px 0}button{cursor:pointer}</style><h1>Fixpunkte Kanton Wallis</h1><p>KML-Link kopieren und in <a href="https://map.geo.admin.ch">GeoAdmin</a> importieren. Quelle: Gemeinde-TXT-Dateien. LV95 vorläufig angenommen.</p><ul>"""+rows+"""</ul><script>document.querySelectorAll('button[data-path]').forEach(b=>b.onclick=async()=>{const u=new URL(b.dataset.path,location.href).href;try{await navigator.clipboard.writeText(u);b.textContent='Kopiert'}catch(e){prompt('KML-Link',u)}})</script></html>""",encoding="utf-8")
Path("site/.nojekyll").touch()


# Gemeinsame Karte: gleiche Punktattribute und Stile, in handlichen KML-Teilen.
# 5 MB ist eine vorsorgliche Zielgrösse, keine offizielle GeoAdmin-Grenze.
import copy
parts_dir = Path("site/gesamt")
parts_dir.mkdir(exist_ok=True)
part_files = []
limit = 5_000_000
q = lambda tag: "{"+NS+"}"+tag
styles = None
batch_root = batch_doc = None
batch_size = batch_count = 0

def new_batch():
    root = ET.Element(q("kml"))
    doc = add(root,"Document")
    add(doc,"name","Fixpunkte Wallis - Teil "+str(len(part_files)+1))
    for style in styles:
        doc.append(copy.deepcopy(style))
    return root, doc

def save_batch():
    filename = f"Wallis_{len(part_files)+1:03d}.kml"
    target = parts_dir / filename
    ET.ElementTree(batch_root).write(target,encoding="utf-8",xml_declaration=True)
    part_files.append((target,batch_count))
    print(f"{filename}: {batch_count} Punkte, {target.stat().st_size} Bytes")

for file in sorted(out.rglob("*.kml")):
    source_doc = ET.parse(file).getroot().find(q("Document"))
    if styles is None:
        styles = source_doc.findall(q("Style"))
        batch_root,batch_doc = new_batch()
        batch_size = len(ET.tostring(batch_root,encoding="utf-8"))
    for point in source_doc.findall(q("Placemark")):
        size = len(ET.tostring(point,encoding="utf-8"))
        if batch_count and batch_size + size > limit:
            save_batch()
            batch_root,batch_doc = new_batch()
            batch_size = len(ET.tostring(batch_root,encoding="utf-8"))
            batch_count = 0
        batch_doc.append(point)
        batch_size += size
        batch_count += 1
if batch_count:
    save_batch()
if len(part_files) == 1:
    old,n = part_files[0]
    target = parts_dir / "Wallis.kml"
    old.rename(target)
    part_files[0] = (target,n)
base = "https://794wgv8vgz-droid.github.io/Fixpunkte_Kanton_Wallis/"
def map_link(files):
    layers = ";".join("KML|"+base+quote(p.relative_to("site").as_posix()) for p,n in files)
    return "https://map.geo.admin.ch/#/map?lang=de&center=2605000,1115000&z=2&topic=ech&bgLayer=ch.swisstopo.pixelkarte-farbe&layers="+quote(layers,safe=":/;")

if part_files:
    total = sum(n for p,n in part_files)
    assert total == sum(n for name,url,n in links)
    all_url = html.escape(map_link(part_files),quote=True)
    parts_html = "".join(f'<li><a href="{html.escape(map_link([(p,n)]),quote=True)}">Teil {i} in GeoAdmin öffnen</a> ({n} Punkte) · <a href="{quote(p.relative_to("site").as_posix())}">KML</a></li>' for i,(p,n) in enumerate(part_files,1))
    single = '<p><a href="gesamt/Wallis.kml">Gesamte KML-Datei</a> <button data-path="gesamt/Wallis.kml">KML-Link kopieren</button></p>' if len(part_files)==1 else ''
    section = f'<section style="border:1px solid #aaa;padding:16px;border-radius:8px"><h2>Gesamter Kanton Wallis</h2><p>{total:,} Punkte aus {len(links)} Gemeindedateien, {len(part_files)} KML-Teile.</p><p><a style="display:inline-block;background:#245b38;color:white;padding:12px 18px;border-radius:5px" href="{all_url}">Alle Fixpunkte in GeoAdmin öffnen</a></p>{single}<p>Bei langsamer Darstellung einzelne Teile öffnen:</p><ul>{parts_html}</ul></section><h2>Einzelne Gemeinden</h2>'
    index = Path("site/index.html")
    page = index.read_text(encoding="utf-8")
    index.write_text(page.replace("<h1>Fixpunkte Kanton Wallis</h1>","<h1>Fixpunkte Kanton Wallis</h1>"+section,1),encoding="utf-8")


# Eine einzige KMZ-Datei für den Online-Dateiimport.
if part_files:
    import zipfile
    combined = ET.Element(q("kml"))
    doc = add(combined,"Document")
    add(doc,"name","Fixpunkte Kanton Wallis")
    for style in styles:
        doc.append(copy.deepcopy(style))
    for p,n in part_files:
        source_doc = ET.parse(p).getroot().find(q("Document"))
        for placemark in source_doc.findall(q("Placemark")):
            doc.append(placemark)
    with zipfile.ZipFile("site/gesamt/Wallis.kmz","w",compression=zipfile.ZIP_DEFLATED,compresslevel=6) as archive:
        archive.writestr("doc.kml",ET.tostring(combined,encoding="utf-8",xml_declaration=True))
    print("Wallis.kmz:",Path("site/gesamt/Wallis.kmz").stat().st_size,"Bytes")
    index = Path("site/index.html")
    page = index.read_text(encoding="utf-8")
    page = page.replace("<h2>Gesamter Kanton Wallis</h2>","<h2>Gesamter Kanton Wallis</h2><p><a href='gesamt/Wallis.kmz'>Alle Punkte als eine KMZ-Datei</a> <button data-path='gesamt/Wallis.kmz'>KMZ-Link kopieren</button></p>",1)
    index.write_text(page,encoding="utf-8")
