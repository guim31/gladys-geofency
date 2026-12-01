# Geofency

Anwesenheit in Gladys über die Zonen der iOS-App **Geofency** (und von **Locative**, die dieselbe Art von Webhook
sendet): Wenn dein iPhone eine Zone betritt oder verlässt, ruft die App Gladys auf, und Gladys weiß sofort, wer zu Hause
ist, in welcher Zone und seit wann. Kein Cloud-Dienst dazwischen: Das Telefon spricht direkt mit deinem Gladys.

> Ohne die Hardware entwickelt: Rückmeldungen willkommen. Die Webhooks von Geofency und Locative wurden in ihrem genauen
> Format (JSON und Formular) nachgespielt, nicht von einem echten iPhone gesendet. Erzähl uns auf
> [GitHub](https://github.com/guim31/gladys-geofency/issues), wie es läuft.

## Was du brauchst

- Gladys Assistant 5.2.0 oder neuer.
- Ein iPhone mit [Geofency](https://www.geofency.com/) (kostenpflichtig) oder Locative, deine Zonen in der App
  eingerichtet.
- Von unterwegs: Gladys Plus (seine Webhook-URL) oder ein VPN ins Heimnetz.

## Erste Schritte

### 1. Integration installieren

In Gladys: **Integrationen → Von GitHub installieren**, Adresse `https://github.com/guim31/gladys-geofency`.

### 2. Token wählen

Gib in der Konfiguration der Integration ein **geheimes Token** mit mindestens 8 Zeichen (Buchstaben und Ziffern) ein.
Die lokale Adresse lehnt jede Anfrage ohne es ab.

### 3. App einrichten

Der Konfigurationsbildschirm zeigt die einzugebende Adresse, zum Beispiel `http://192.168.1.10:49200/mein-geheimes-token`.

- **Geofency**: Öffne eine Zone → **Webhook**, trage die Adresse für **Entry** und **Exit** ein, Methode **POST**,
  Format **JSON** (Formular geht auch). Wiederhole das für jede Zone oder nutze dieselben Einstellungen für alle.
- **Locative**: **Einstellungen** → globale HTTP-Einstellungen, die Adresse für beide Auslöser, Methode **POST**. Der
  Knopf **Send test request** von Locative bekommt die Antwort `OK: test received`.

Hänge `?person=Alice` an die Adresse an, um das Telefon zu benennen (`…/mein-geheimes-token?person=Alice`). Das Token
kann auch als Passwort der HTTP-Authentifizierung der App gesendet werden.

**Unterwegs** ist das Telefon nicht mehr in deinem WLAN und erreicht die lokale Adresse nicht. Zwei Wege:

- **Gladys Plus**: Nimm die Webhook-URL unten auf dem Konfigurationsbildschirm („Geofency und Locative von überall“),
  ohne Token: Die URL selbst ist das Geheimnis. Empfohlen.
- **VPN** (WireGuard, Tailscale…) auf dem Telefon, mit der lokalen Adresse.

Öffne den Port der Integration nicht an deinem Router: Sonst könnte jeder Tokens ausprobieren.

### 4. Telefon hinzufügen

Lass das Telefon eine Zone betreten oder verlassen (oder sende ein Testereignis aus der App): Es erscheint unter
**Entdecken**. Füge es hinzu und gib ihm den Namen, den du willst.

## Konfiguration

| Einstellung                 | Bedeutung                                                                                                |
| --------------------------- | -------------------------------------------------------------------------------------------------------- |
| Geheimes Token              | Von der lokalen Adresse verlangt (Pfad, Parameter `token` oder HTTP-Passwort).                           |
| Zonen „Zuhause“             | Namen der Zonen, die „zu Hause“ bedeuten, durch Kommas getrennt; Groß-/Kleinschreibung und Akzente egal. |
| Gladys-Haus                 | Das Haus für die Entfernung; leer: das erste mit Standort.                                               |
| Koordinaten teilen          | Standardmäßig aus: Nur die Entfernung verlässt die Integration. An: Kartenlinks.                         |
| Sprache der Namen und Texte | Sprache der Funktionsnamen und der erzeugten Texte (standardmäßig Französisch).                          |

Die Aktion **Nicht hinzugefügte Telefone vergessen** entfernt die nie hinzugefügten Telefone aus „Entdecken“.

## Die Geräte

Ein Gerät pro Telefon (die Geräte-ID der App). Seine Funktionen:

- **Zu Hause**: 1, solange das Telefon in einer Zone „Zuhause“ ist, sonst 0.
- **Anwesenheit**: ein Signal „zu Hause gesehen“ alle 5 Minuten, solange es dort ist, für die Szenenaktion
  „Anwesenheit eines Benutzers prüfen“ von Gladys.
- **Aktuelle Zone**: die zuletzt betretene und noch nicht verlassene Zone, oder „Keine Zone“.
- **Letztes Zonenereignis**: zum Beispiel „Betreten: Büro, 30.11. 12:40“.
- **Entfernung Zuhause (letzte Zone)**: in km, ab der mit dem letzten Ereignis gesendeten Position (die des Telefons,
  wenn Geofency sie sendet, sonst die Mitte der Zone). Nur mit einem Gladys-Haus mit Standort.

Zonen können sich überlappen: Das Telefon bleibt zu Hause, solange eine seiner Zonen eine Zone „Zuhause“ ist. iBeacons
von Geofency zählen als Zonen. Wenn eine App einen Webhook wiederholt, wird das wiederholte Ereignis ignoriert. Ein Betreten einer Zone, in der das Telefon schon ist, heißt, dass iOS das Verlassen verloren hat: Es zählt als neues Betreten (und bei einer Zone „Zuhause“ als neue Ankunft). Das erste Ereignis eines neuen Telefons in einer Zone „Zuhause“ ist ebenfalls eine Ankunft.

## Dashboard

Das Widget **Telefone und Zonen** listet jedes in Gladys hinzugefügte Telefon mit seiner Zone als Plakette (grün zu
Hause, blau in einer anderen Zone, grau in keiner) und seit wann. Ein Tipp auf ein Telefon zeigt sein letztes Ereignis,
seine Entfernung und einen Kartenlink, wenn du die Koordinaten teilst.

## Szenen

### Auslöser

- **Telefon kommt nach Hause**: Das Telefon betritt nach einer Abwesenheit eine Zone „Zuhause“.
- **Telefon verlässt das Zuhause**: Das Telefon verlässt seine letzte Zone „Zuhause“.
- **Telefon betritt eine Zone**: jede Zone oder die, die du eingibst (genauer Name wie in der App).
- **Telefon verlässt eine Zone**: dasselbe beim Verlassen.

Jeder lässt sich auf ein Telefon beschränken und gibt dessen Namen und die Uhrzeit an die Aktionen weiter (bei den
letzten beiden auch die Zone).

### Aktion

**Abfragen, wo ein Telefon ist** liefert einen Satz wie „Alice ist seit 14:05 in Büro“, ob das Telefon zu Hause ist,
die aktuelle Zone, seit wann, die Zeit des letzten Ereignisses, die Entfernung und den Kartenlink (falls geteilt).

### Szenenideen

- Ankunft der letzten Person: Heizung auf Komfort und Licht an.
- Alle sind weg: „Anwesenheit eines Benutzers prüfen“ mit der Funktion Anwesenheit, dann Alarm scharf schalten.
- Büro verlassen: „Bin unterwegs“ mit dem Satz der Aktion senden.

## Fehlerbehebung

- **Nichts unter „Entdecken“**: Prüfe die Adresse in der App und das Token; die Protokolle der Integration zählen
  abgelehnte Anfragen. Die Adresse im Browser antwortet „Not a Geofency or Locative zone event“: Der Empfänger ist
  erreichbar.
- **401 Unauthorized**: falsches Token oder Token kürzer als 8 Zeichen.
- **Geht zu Hause, nicht unterwegs**: normal ohne Gladys Plus oder VPN, siehe Schritt 3.
- **Nicht zu Hause, obwohl in der Zone**: Der Name der Zone muss unter „Zonen „Zuhause““ stehen.

## Grenzen

- Die App entscheidet, wann sie sendet: iOS kann ein Zonenereignis um einige Minuten verzögern.
- Keine GPS-Spur, nur Betreten und Verlassen von Zonen. Die Koordinaten bleiben im Speicher, nie auf der Festplatte.
- Höchstens 20 Telefone.
- Danksagung: Formate geprüft an den Home-Assistant-Integrationen `geofency` und `locative` (Apache 2.0). Keine
  Verbindung zu Geofency oder Locative.
