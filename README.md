# Fixpunkte Kanton Wallis

Automatische Umwandlung von Gemeinde-TXT-Dateien zu KML für GeoAdmin.

## Einrichtung
1. Unter Settings → Pages → Source **GitHub Actions** wählen.
2. TXT-Dateien in den Ordner `daten/` kopieren und nach `main` pushen (z. B. mit GitHub Desktop).
3. Unter Actions den Workflow kontrollieren oder manuell starten.
4. Die Übersicht nach erfolgreicher Veröffentlichung öffnen: https://794wgv8vgz-droid.github.io/Fixpunkte_Kanton_Wallis/
5. Die KML-Adresse einer Gemeinde kopieren und in map.geo.admin.ch als KML-URL importieren.

## Format
`Punktnummer,E,N,Höhe,Code` (Komma getrennt, ohne Kopfzeile). Leere Dateien werden übersprungen. Fehlende Höhen sind erlaubt. LV95 (EPSG:2056) wird vorläufig als Quelle angenommen und nach WGS84 (EPSG:4326) transformiert. Vor fachlicher Nutzung das Bezugssystem bestätigen. Höhen werden nur als Attribute gespeichert. Farben sind frei gewählte Visualisierung der Codes, keine amtliche Legende.

Die Daten stammen aus den hochgeladenen TXT-Dateien. Nur Daten veröffentlichen, für die eine öffentliche Weitergabe zulässig ist. Bei Änderungen den KML-Layer in GeoAdmin neu importieren, falls er nicht aktualisiert wird.
