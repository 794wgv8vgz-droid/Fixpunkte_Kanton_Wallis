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
