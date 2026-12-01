# SafeKeys return flow

Ten dokument opisuje pelny przeplyw zwrotu przedmiotu RFID do przypisanej skrytki.

## Cel

Zwrot jest uruchamiany po przylozeniu do master readera tagu przedmiotu, ktory:

- istnieje w bazie jako `RfidItem`,
- ma `assignedLocker` ustawione na `1`, `2` albo `3`,
- ma status `CHECKED_OUT` (albo `RETURN_PENDING` pozostawiony przez starsza wersje).

Taki skan nie daje dostepu jak karta uzytkownika. Backend tworzy sesje zwrotu, wysyla do ESP32 komende `RETURN_ITEM`, a firmware otwiera docelowa skrytke i prowadzi lokalny tryb zwrotu.

## Statusy przedmiotu RFID

- `IN_LOCKER` - przedmiot jest w przypisanej skrytce.
- `CHECKED_OUT` - przedmiot zostal wydany i moze rozpoczac zwrot po skanie master readera.
- `RETURN_PENDING` - przejsciowy stan tworzenia sesji i stan zgodnosci ze starsza wersja; serwer po przerwaniu zwrotu przywraca `CHECKED_OUT`.
- `RETURN_IN_PROGRESS` - trwa aktywna sesja zwrotu.
- `CONFLICT` - wykryto zly przedmiot, zla skrytke albo inna niespojnosc.
- `UNKNOWN` - stan nieznany.
- `UNASSIGNED` - przedmiot nie ma przypisanej skrytki i nie moze uruchomic zwrotu.

Tagi administracyjne `klucz_master` i `karta_master` nie sa traktowane jako zwracane przedmioty.

## Statusy sesji zwrotu

- `PENDING` - sesja utworzona, przed wyslaniem / uruchomieniem komendy.
- `IN_PROGRESS` - polecenie zwrotu jest w kolejce; fizyczne uruchomienie ESP32 potwierdza osobny komunikat `started`.
- `COMPLETED` - wykryto oczekiwany tag w przypisanej skrytce i warunki zakonczenia zostaly spelnione.
- `FAILED` - wykryto blad, np. zly UID albo zla skrytke.
- `EXPIRED` - minelo okno czasu zwrotu.
- `CANCELLED` - operator anulowal sesje z panelu.

Domyslny timeout sesji to `120000 ms` (`returnSessionTimeoutMs` w konfiguracji urzadzenia). Zmienna srodowiskowa `RETURN_SESSION_TIMEOUT_MS` ustala wartosc domyslna; backend ogranicza zakres do `30000..300000 ms`. Ten sam czas jest zapisywany jako termin sesji i wysylany do ESP32 w `RETURN_ITEM`.

## Backend

Nowe elementy danych:

- `RfidItem.assignedLocker`
- `RfidItem.status`
- `RfidItem.currentLocker`
- `RfidItem.lastDetectedAt`
- `RfidItem.conflictReason`
- kolekcja `ReturnSession`

Nowe API:

- `GET /returns` - aktywne i historyczne sesje, opcjonalnie `status=ACTIVE|HISTORY|...`.
- `GET /returns/summary` - liczniki dashboardu.
- `POST /returns/:sessionId/cancel` - anulowanie sesji.
- `POST /device/sync` - glowna sciezka HTTPS dla komunikatu `return.progress` przy niedostepnym WebSocket. `POST /device/return-progress` pozostaje kompatybilnym endpointem.

Nowe eventy Socket.IO:

- `rfid-item-changed`
- `return-session-changed`
- `return.started`
- `return.in_progress`
- `return.item_detected`
- `return.door_opened`
- `return.door_closed`
- `return.item_removed`
- `return.completed`
- `return.failed`
- `return.expired`

## Firmware ESP32

Nowe komendy z backendu:

- `RETURN_ITEM`
- `CANCEL_RETURN_ITEM`

`RETURN_ITEM` niesie m.in. `sessionId`, `expectedUid`, `assignedLocker`, `timeoutMs` i `requireDoorSensor`. Pole `holdLockUntilCompleted` ma wartosc `false`; firmware ignoruje starsza wartosc `true`.

Firmware wysyla postep jako `return.progress` przez WebSocket urzadzenia, z fallbackiem HTTP przez `/device/sync`. Typowe eventy:

- `started`
- `item_removed`
- `item_detected`
- `door_opened`
- `door_closed`
- `completed`
- `failed`
- `timeout`

Prototyp ma ustawiony impuls `500 ms` niezalezny od czasu sesji (domyslnie `120000 ms`). Wartosci `500 ms` nie potwierdzono dokumentacja dokladnego wariantu zamka 2728 ani pomiarem na urzadzeniu; przed uruchomieniem trzeba sprawdzic parametry katalogowe i skutecznosc otwarcia. Cewka jest wylaczana przez timer ESP32 oraz petle firmware. Zwrot wymaga wykrycia oczekiwanego UID w przypisanej skrytce i zamknietego kontaktronu.

## Czujniki MC-38

Czujniki drzwi sa wymagane:

- backend: warunek zamknietych drzwi jest zawsze wlaczony,
- firmware: `ENABLE_DOOR_SENSORS = true`.

Piny zdefiniowane w aktualnym firmware:

| Skrytka | GPIO |
| --- | --- |
| S1 | GPIO33 |
| S2 | GPIO19 |
| S3 | GPIO23 |

Wejscia pracuja jako `INPUT_PULLUP`, a stan zamkniety jest aktywny niskim poziomem (`DOOR_SENSOR_ACTIVE_LOW = true`), czyli zamkniety MC-38 zwiera wejscie do GND.

Wybrane GPIO omijaja piny RFID SPI/SS (`18`, `16`, `17`, `14`, `13`, `15`, `32`), przekaznikow (`27`, `26`, `25`), WS2812B (`4`) i I2C (`21`, `22`).

## Konflikty i timeouty

- Skan przedmiotu bez `assignedLocker` ustawia / zostawia status `UNASSIGNED` i nie otwiera skrytki.
- Skan przedmiotu `IN_LOCKER` nie otwiera skrytki i loguje `RETURN_ITEM_ALREADY_IN_LOCKER`.
- Skan przedmiotu o statusie innym niz `CHECKED_OUT` lub historyczne `RETURN_PENDING` nie rozpoczyna zwrotu.
- Obcy tag w docelowej skrytce powoduje `CONFLICT`.
- Wykrycie zwracanego tagu w zlej skrytce powoduje `CONFLICT`.
- Timeout lub anulowanie przywraca przedmiot do `CHECKED_OUT`, zeby kolejny skan master readera mogl rozpoczac nowa sesje.
- Klucz wykryty w skrytce bez aktywnej sesji ma status `CONFLICT` (`unconfirmed_return`) i wymaga wyjasnienia; samo wykrycie nie potwierdza zwrotu.

## Test manualny

1. Ustaw przedmiot RFID z `assignedLocker=1` i `status=CHECKED_OUT`.
2. Przyloz jego tag do master readera.
3. Sprawdz w panelu `Zwroty`, czy pojawila sie sesja `IN_PROGRESS`.
4. Sprawdz kolejke polecen, czy ESP32 dostalo `RETURN_ITEM` dla `S1`.
5. Odloz przedmiot do readera S1.
6. Otworz drzwi i przyloz klucz do czytnika skrytki; przy otwartych drzwiach sesja trwa dalej.
7. Zamknij drzwi; sesja konczy sie tylko jezeli w czytniku nadal jest oczekiwany UID.
8. Sprawdz, czy przedmiot ma `status=IN_LOCKER`, `currentLocker=1` i odswiezony `lastDetectedAt`.

Testy automatyczne backendu:

```bash
cd software
npm test
```

Build firmware:

```bash
cd hardware/safekeys
platformio run
```
