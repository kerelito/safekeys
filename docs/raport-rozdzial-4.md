# Rozdział 4. Implementacja i weryfikacja oprogramowania SafeKeys

Stan repozytorium: 30 listopada 2026 r. Opis dotyczy kodu w tym repozytorium i lokalnych testów. Nie wykonano wdrożenia ani testu z rzeczywistym zamkiem.

## 4.1. Architektura i technologie

SafeKeys ma trzy warstwy. ESP32 odczytuje cztery czytniki RC522 (trzy skrytkowe i jeden administracyjny), klawiaturę I2C i trzy kontaktrony MC-38; steruje trzema przekaźnikami aktywnymi stanem niskim oraz paskiem 35 diod WS2812B. Serwer Node.js/Express weryfikuje kody i RFID, prowadzi kolejkę poleceń oraz sesje zwrotu i zapisuje dane w MongoDB przez Mongoose. Panel to statyczne HTML/CSS/JavaScript, REST i Socket.IO.

| Warstwa | Technologia / wersja w sprawdzonym środowisku |
| --- | --- |
| Firmware | ESP32 Dev Module, PlatformIO `espressif32` 6.13.0, Arduino ESP32 2.0.17 (`framework-arduinoespressif32` 3.20017.241212), protokół urządzenia 2 |
| Biblioteki firmware | ArduinoJson 7.4.3, Adafruit NeoPixel 1.15.5, PCF8574 0.4.5, I2CKeyPad 0.5.2, MFRC522 1.4.12, WebSockets 2.7.3 |
| Serwer | Docelowy Node.js ≥20.19.0 i <21 według `engines` (wymóg Mongoose 9.13.1); lokalne testy wykonano na Node.js 24.15.0. Express 5.2.1, Mongoose 9.13.1, `ws` 8.23.1, Socket.IO 4.8.3, express-session 1.19.0, Nodemailer 10.6.1 |
| Panel | HTML5, CSS, JavaScript w przeglądarce, klient Socket.IO dostarczany przez serwer |
| Baza | MongoDB; wersja serwera bazy nie jest przypięta w repozytorium ani zweryfikowana lokalnie |

Główna ścieżka urządzenie–serwer to WSS `/device/ws`. Po utracie WSS firmware korzysta z HTTPS `/device/sync` oraz odpytywania `/device/actions`. Panel używa endpointów Express i osobnego, uwierzytelnionego połączenia Socket.IO. ESP32 nie łączy się bezpośrednio z MongoDB ani z panelem.

## 4.2. Algorytm ESP32

1. Podczas startu firmware konfiguruje piny przekaźników jako wyjścia i ustawia je w stanie wyłączenia. Dla każdego zamka tworzy niezależny timer `esp_timer` odcinający impuls. Inicjuje I2C, RFID, LED, kontaktrony, pamięć NVS i zadanie sieciowe.
2. Pętla główna rozpoczyna się od kontroli czasu impulsów i stanu sesji zwrotu. Następnie obsługuje Wi-Fi, LED, klawiaturę, czytniki RFID, kontaktrony i wyniki sieciowe. Obecność RFID wymaga trzech zgodnych skanów; usunięcie znacznika jest filtrowane liczbą brakujących skanów i czasem 900 ms.
3. Kod z klawiatury albo znacznik z czytnika administracyjnego jest wysyłany do serwera. Po poprawnej autoryzacji użytkownika firmware udostępnia tylko skrytki wynikające z maski dostępu. Znacznik przedmiotu wydanego uruchamia oddzielny przepływ zwrotu.
4. Dla `RETURN_ITEM` ESP32 zapisuje identyfikator sesji, przypisaną skrytkę, oczekiwany UID i czas końca. Zleca **jeden impuls** zamka, po czym prowadzi sesję bez podtrzymywania cewki. Starsze pole `holdLockUntilCompleted=true` nie włącza zasilania ciągłego.
5. Firmware raportuje `started`, `item_detected`, `item_removed`, `door_opened`, `door_closed`, `completed`, `failed` lub `timeout`. Lokalnie kończy zwrot tylko wtedy, gdy oczekiwany UID **nadal jest widoczny** w czytniku przypisanej skrytki i kontaktron wskazuje zamknięte drzwi. Błędny UID lub zła skrytka kończą sesję błędem. Anulowanie i timeout wyłączają przekaźnik i usuwają z kolejki niewykonany impuls tej skrytki.
6. LED sygnalizują stan zwykły, autoryzację, zwrot, błąd, brak łączności i synchronizację. Segmenty skrytek otrzymują także ocenę stanu z serwera. Podstawowe znaczenia to zielony dla znanego przedmiotu i zamkniętych drzwi, żółty dla ostrzeżenia oraz czerwony dla błędu lub nieznanego przedmiotu.

Kontaktrony pracują jako `INPUT_PULLUP`, aktywne niskim poziomem na GPIO33/19/23. Przekaźniki mają GPIO27/26/25. Wejścia dodatkowych czujników zamka są w tym wariancie wyłączone (`ENABLE_LOCKER_SWITCH_INPUTS=false`).

## 4.3. Autoryzacja i zwrot klucza

Kod czterocyfrowy jest weryfikowany przez serwer względem aktywnych kodów i terminu ważności; firmware stosuje ograniczenie kolejnych nieudanych prób. Znacznik użytkownika RFID jest sprawdzany względem aktywnego `RfidUser.allowedLockers`. Typy `klucz_master` i `karta_master` zachowują uprawnienia administracyjne i nie są przedmiotami do zwrotu. Serwer blokuje zapis tego samego UID jednocześnie jako użytkownika i przedmiotu, a zastane kolizje odrzuca podczas autoryzacji (`RFID_UID_CONFLICT`). Znacznik wydanego przedmiotu nie dostaje dostępu użytkownika: serwer sprawdza `RfidItem.active`, przypisaną skrytkę, status `CHECKED_OUT` (lub historyczny `RETURN_PENDING`) i brak równoległej sesji dla tego przedmiotu lub skrytki.

Po poprawnym skanie serwer tworzy `ReturnSession`, zmienia stan przedmiotu najpierw na `RETURN_PENDING`, a po zakolejkowaniu `RETURN_ITEM` na `RETURN_IN_PROGRESS`. Czas `returnSessionTimeoutMs` z konfiguracji urządzenia wyznacza zarówno `expiresAt` w bazie, jak i `timeoutMs` w komendzie; domyślnie wynosi 120 000 ms (lub wartość środowiskową ograniczoną do 30 000–300 000 ms). Status sesji `IN_PROGRESS` oznacza **zakolejkowane polecenie**, nie fizyczne otwarcie; ESP32 potwierdza uruchomienie komunikatem `started`. Serwer nie potwierdza zwrotu na podstawie samego skanu administracyjnego, samego UID z czytnika skrytkowego ani samych zamkniętych drzwi. Potwierdzenie wymaga zgodnego UID, numeru przypisanej skrytki i stanu `doorClosed=true` w aktywnej sesji. Wtedy zapisuje `COMPLETED`, `IN_LOCKER` i `currentLocker` oraz emituje zmiany do panelu.

Po anulowaniu lub wygaśnięciu przedmiot wraca do `CHECKED_OUT`, więc ponowne przyłożenie znacznika może utworzyć nową sesję. Niewysłane polecenie otwarcia jest oznaczane jako nieudane, a do urządzenia trafia `CANCEL_RETURN_ITEM`. Jeśli bez aktywnej sesji synchronizacja wykaże fizyczną obecność wcześniej wydanego klucza, serwer ustawia `CONFLICT` z przyczyną `unconfirmed_return`; panel pokazuje alert. Wyjęcie tego klucza z przypisanej skrytki przywraca stan `CHECKED_OUT`. Wykrycie innego klucza w skrytce docelowej lub oczekiwanego klucza w złej skrytce jest konfliktem i nie omija reguł przypisania.

## 4.4. Stany

| Sesja | Przedmiot | Znaczenie / przejście |
| --- | --- | --- |
| brak sesji | `IN_LOCKER` | Potwierdzony przedmiot w przypisanej skrytce. |
| brak sesji | `CHECKED_OUT` | Klucz wydany; uprawniony znacznik może rozpocząć zwrot. |
| `PENDING` | `RETURN_PENDING` | Krótki etap zapisu sesji i przygotowania polecenia. |
| `IN_PROGRESS` | `RETURN_IN_PROGRESS` | Polecenie `RETURN_ITEM` w kolejce lub sesja aktywna w ESP32; oczekiwanie na UID i drzwi. |
| `COMPLETED` | `IN_LOCKER` | Właściwy UID w przypisanej skrytce oraz zamknięte drzwi. |
| `CANCELLED` / `EXPIRED` | `CHECKED_OUT` | Można rozpocząć nową sesję po ponownym skanie. |
| `FAILED` | `CHECKED_OUT` lub `CONFLICT` | Błąd techniczny umożliwia ponowienie; zły UID/skrytka wymaga wyjaśnienia konfliktu. |
| brak aktywnej sesji | `CONFLICT` | Klucz wykryty w skrytce bez potwierdzonego zwrotu (`unconfirmed_return`) albo inne naruszenie przypisania. |

Stany `UNKNOWN` i `UNASSIGNED` są modelowane dla przedmiotów, ale nie uprawniają do rozpoczęcia zwrotu. Sesje są wygaszane na serwerze co 5 s oraz przy odczycie listy i nowym skanie; lokalny timeout firmware pozostaje niezależny.

## 4.5. Sterowanie zamkami i zasilanie

Zamek 2728 ma parametry zadane dla projektu: 12 V, 0,4 A, praca impulsowa. Firmware używa wyłącznie impulsu: dla każdego zamka `esp_timer` wyłącza wyjście po czasie impulsu, a pętla główna ma dodatkową kontrolę i wyłącza cewkę po upływie tego czasu. Start timera, który się nie powiedzie, natychmiast wyłącza wyjście i zwraca błąd. Anulowanie, timeout i zakończenie sesji także wymuszają wyłączenie. Utrata Wi-Fi lub WSS nie wydłuża impulsu, ponieważ odcięcie odbywa się lokalnie. Przy zaniku zasilania przekaźnik powinien przejść do stanu bez zasilania cewki, ale to wymaga sprawdzenia konkretnego układu wykonawczego.

W kodzie jest obecnie **prototypowe ustawienie 500 ms** i niezależny limit sesji 120 000 ms. `lockPulseMs` przesłane z serwera nie podnosi tego limitu firmware. **500 ms nie jest potwierdzonym dopuszczalnym ani skutecznym czasem dla zamka 2728.** Przed eksploatacją trzeba uzyskać kartę katalogową dokładnego wariantu, ustalić maksymalny czas i cykl pracy oraz zmierzyć skuteczność otwarcia. Sam timer programowy nie zabezpiecza przed zawieszeniem całego MCU, sklejeniem styków przekaźnika lub błędnym okablowaniem; dla sprzętowej gwarancji odcięcia potrzebny jest niezależny ogranicznik czasu/zasilania cewki.

Znaleziono [kartę katalogową wariantu HD2728L-12-28A](https://cdn-shop.adafruit.com/product-files/5065/5065_C16212.pdf), który ma podany prąd 0,43 A przy 12 V, maksymalny jednorazowy czas zasilania 25 s i cykl pracy 25%. Oznaczenie wariantu oraz prąd różnią się od danych zamka prototypu (2728, 0,4 A). Bez potwierdzenia producenta i oznaczenia na fizycznym egzemplarzu **nie można przenieść tych limitów na użyty zamek**; wartości z tej karty nie zostały użyte jako parametry firmware.

`OPEN_LOCKS_PARALLEL=false`. Polecenia otwarcia wielu skrytek są kolejkowane po jednej, a pojedyncze żądanie przy już aktywnym przekaźniku czeka na zakończenie impulsu. Panel nadal może zlecić otwarcie jednej lub wszystkich skrytek; potwierdzenie polecenia oznacza przyjęcie do wykonania, a nie pomiar ruchu rygla. Trzy cewki jednocześnie pobierałyby nominalnie 1,2 A (3 × 0,4 A), pozostawiając 0,8 A z zasilacza 12 V/2 A na resztę układu. Sekwencja ogranicza nominalne chwilowe obciążenie cewek do 0,4 A i pozostawia 1,6 A przed uwzględnieniem prądu innych elementów, strat, rozruchu i tolerancji zasilacza. Nie wykonano pomiaru prądu prototypu.

## 4.6. Komunikaty JSON

Poniższe wartości są demonstracyjne. Struktury odpowiadają formatom generowanym przez firmware i serwer; czasy i identyfikatory są przykładami, a nie zapisem testu fizycznego. Uwierzytelnienie urządzenia jest przenoszone w nagłówku `x-device-key`, pominiętym w przykładach.

Skan znacznika przy czytniku administracyjnym, wysyłany przez WSS:

```json
{"type":"tag.verify","deviceId":"esp32-main","messageId":"demo-tagverify-41","seq":41,"payload":{"tagId":"9A644335"}}
```

Odpowiedź serwera po rozpoczęciu zwrotu; obiekt sesji ma pola generowane przez `mapReturnSession`:

```json
{"type":"tag.verify.result","requestId":"demo-tagverify-41","uid":"9A644335","ok":true,"known":true,"isMaster":false,"accessibleLockersMask":0,"lockers":[],"userId":null,"displayName":"Klucz sali 12","serverTime":"2026-11-30T12:00:00.050Z","returnStarted":true,"returnSession":{"id":"507f1f77bcf86cd799439012","sessionId":"demo-return-1","itemId":"507f191e810c19729de860ea","itemName":"Klucz sali 12","tagUid":"9A644335","assignedLocker":2,"status":"IN_PROGRESS","startedAt":"2026-11-30T12:00:00.010Z","expiresAt":"2026-11-30T12:02:00.010Z","completedAt":null,"failedAt":null,"failureReason":null,"sourceReader":"master-rfid","doorOpenedAt":null,"doorClosedAt":null,"rfidDetectedAt":null,"createdBy":null,"deviceId":null,"commandId":"507f1f77bcf86cd799439011","detectedUid":null,"detectedLocker":null,"doorClosed":null,"rfidOnly":false,"diagnostics":{"requireDoorSensor":true,"timeoutMs":120000},"remainingMs":119960,"durationMs":null,"createdAt":"2026-11-30T12:00:00.010Z","updatedAt":"2026-11-30T12:00:00.040Z"}}
```

Polecenie serwera w ramce `commands` (pokazano dane demonstracyjne):

```json
{"type":"commands","protocolVersion":2,"serverTime":"2026-11-30T12:00:00.050Z","commands":[{"id":"507f1f77bcf86cd799439011","type":"RETURN_ITEM","locker":2,"payload":{"sessionId":"demo-return-1","itemId":"507f191e810c19729de860ea","itemName":"Klucz sali 12","tagUid":"9A644335","expectedUid":"9A644335","assignedLocker":2,"timeoutMs":120000,"holdLockUntilCompleted":false,"requireDoorSensor":true},"source":"master-rfid","actor":null,"status":"delivered","deliveryCount":1,"createdAt":"2026-11-30T12:00:00.010Z"}]}
```

Postęp zwrotu i potwierdzenie przyjęcia polecenia urządzenia:

```json
{"type":"return.progress","deviceId":"esp32-main","messageId":"demo-return-44","seq":44,"payload":{"sessionId":"demo-return-1","event":"item_detected","locker":2,"doorClosed":false,"uid":"9A644335"}}
```

```json
{"type":"command.ack","deviceId":"esp32-main","messageId":"demo-cmdack-45","seq":45,"payload":{"commandId":"507f1f77bcf86cd799439011","status":"applied","success":true,"message":"Return session started."}}
```

Migawka skrytek do synchronizacji po ponownym połączeniu:

```json
{"type":"state.batch","deviceId":"esp32-main","messageId":"demo-state-46","seq":46,"bootId":"demo-boot-1","payload":{"full":true,"bootId":"demo-boot-1","reason":"resync","lockers":[{"locker":1,"hasTag":true,"tagId":"1A2B3C4D","doorClosed":true,"lockClosed":true,"version":3},{"locker":2,"hasTag":true,"tagId":"9A644335","doorClosed":true,"lockClosed":true,"version":8},{"locker":3,"hasTag":false,"tagId":"","doorClosed":true,"lockClosed":true,"version":2}]}}
```

Zamknięcie drzwi po wykryciu właściwego klucza jest raportowane tym samym formatem `return.progress` z `event="door_closed"`, `doorClosed=true` i UID. Przez HTTPS te same koperty są przekazywane do `/device/sync`; starszy endpoint `/device/return-progress` przyjmuje samą treść postępu.

## 4.7. Synchronizacja, błędy i utrata połączenia

Firmware raportuje wersjonowany `state.batch` po zmianach RFID/kontaktronów oraz pełną migawkę po ponownym połączeniu i okresowo. Serwer odrzuca starsze wersje częściowe, zapisuje `DeviceState` i `Locker`, rozpoznaje znane UID przez `RfidItem`, a wynik statusu odsyła do LED. WSS używa `messageId`, `seq`, potwierdzeń i zapisanych `DeviceMessageReceipt` do obsługi duplikatów. Wstępny ACK z `state.queued=true` oznacza tylko przyjęcie do kolejki; firmware uznaje synchronizację za potwierdzoną dopiero po `locker.status.result` wysłanym po zapisie. Brak wyniku uruchamia ponowienie. Kolejka `DeviceCommand` przechowuje doręczenie, ponowienie i potwierdzenie wykonania. Panel odbiera `locker-status-changed`, `rfid-item-changed` i `return-session-changed`; po odzyskaniu połączenia Socket.IO ponownie pobiera skrytki, przedmioty, sesje, podsumowanie i polecenia.

Gdy WSS jest niedostępny, firmware przechodzi na HTTPS i odpytywanie poleceń. Przekaźniki wyłączają się lokalnie niezależnie od sieci. Jeśli postęp zwrotu nie dotrze, serwer może wygasić sesję; późniejsza migawka obecnego klucza bez sesji daje `CONFLICT`, a nie nieuzasadnione `COMPLETED`. Nie ma trwałej pamięci wszystkich zdarzeń postępu w ESP32, więc przy długiej awarii część szczegółów historii może zginąć. Pełna zgodność czasowa wymaga testu z bazą i urządzeniem.

## 4.8. Serwer, dane, zdarzenia i panel

`server/index.js` konfiguruje REST, sesje panelu, Socket.IO, WSS i uruchomienie po połączeniu z bazą. `services/lockerService.js` zawiera reguły kodów, RFID, skrytek, kolejki urządzenia i zwrotów. `deviceProtocol.js` definiuje formaty protokołu, `deviceWebSocketTransport.js` obsługuje WSS, `returnFlow.js` waliduje przejścia zwrotu, a `lockerValidation.js` dane wejściowe. `models/index.js` definiuje `Code`, `Log`, `Locker`, `RfidUser`, `RfidItem`, `ReturnSession`, `DeviceCommand`, `DeviceState`, `DeviceConfig`, `DeviceMessageReceipt` i użytkowników panelu. Opcjonalna integracja Discord i wysyłka e-mail są osobnymi usługami.

`ReturnSession` przechowuje identyfikator, przedmiot, UID, skrytkę, status, czas startu/wygaśnięcia/zakończenia, wykrycie RFID, stan drzwi i przyczynę błędu. `RfidItem` przechowuje przypisaną oraz bieżącą skrytkę, status i przyczynę konfliktu. `Log` zapisuje zdarzenie, czas, źródło, aktora, skrytkę, UID i szczegóły. `DeviceCommand` zachowuje historię doręczeń i ACK. Zmiany są wysyłane do panelu przez Socket.IO; panel udostępnia widok skrytek, kodów, użytkowników i przedmiotów RFID, zwrotów, alertów, historii zdarzeń i stanu urządzenia.

Role panelu to `master`, `admin`, `operator` i `viewer`. Operator może generować/dezaktywować kody, zlecać otwarcie i anulować zwrot. Master i admin mogą ponadto zarządzać użytkownikami i przedmiotami RFID oraz konfiguracją urządzenia. Operacje zarządzania kontami panelu są ograniczone odrębnymi regułami w endpointach; eksport kopii jest dostępny tylko dla master. Viewer ma dostęp do odczytu. Każde zlecenie z panelu jest dodatkowo sprawdzane na serwerze, a dostępy RFID i przypisanie przedmiotów są weryfikowane osobno.

## 4.9. Zabezpieczenia i ograniczenia

- Hasła panelu są haszowane przez `scrypt`; sesja HTTP ma ciasteczko `httpOnly`, `sameSite=lax` i `secure` w trybie produkcyjnym. Logowanie i mutacje mają ograniczenie częstotliwości. Socket.IO wymaga uwierzytelnionej sesji; endpointy urządzenia wymagają `x-device-key`, a tryb produkcyjny nie startuje bez `DEVICE_API_KEY`.
- Firmware wymaga zaufanego certyfikatu CA dla HTTPS i WSS; `secrets.h` z unikalnymi danymi jest wyłączony z Git. Bez klucza urządzenia lub CA połączenie nie jest otwierane. Przykład `include/secrets.example.h` zawiera tylko puste wartości. Dane dostępowe znajdujące się wcześniej w historii Git trzeba wymienić przed uruchomieniem.
- Serwis lokalny ESP32 używa HTTP Basic bez TLS; należy ograniczyć go do zaufanej sieci serwisowej. `express-session` używa domyślnego magazynu pamięci, więc trwałość sesji i praca wielu instancji serwera wymagają osobnego rozwiązania. Nie przeprowadzono testu penetracyjnego ani testu fizycznego obwodu przekaźnika.

## 4.10. Możliwość rejestracji czasów do badań prototypu

| Operacja | Dane dostępne obecnie | Co dodać do pomiaru end-to-end |
| --- | --- | --- |
| Autoryzacja RFID i kodu | Firmware przechowuje czas wysłania żądania i ma timeout; serwer zapisuje zdarzenia autoryzacji z czasem. | Zapisać lokalny monotoniczny czas skanu/naciśnięcia, wysłania, odpowiedzi i uruchomienia impulsu wraz z `messageId`. |
| Aktualizacja panelu | Zdarzenia Socket.IO oraz znaczniki czasu `Log`/modeli. | Pomiar `performance.now()` przy odbiorze i po renderowaniu, skorelowany z identyfikatorem zdarzenia serwera. |
| Start i koniec zwrotu | `ReturnSession.startedAt`, `rfidDetectedAt`, `doorOpenedAt`, `doorClosedAt`, `completedAt`/`failedAt`; API wylicza `durationMs`. | Oddzielić czas utworzenia sesji, doręczenia polecenia, fizycznego impulsu i pierwszego raportu `started`. |
| Ponowna synchronizacja | `DeviceState.lastSeenAt`, `bootId`, wersje skrytek, log czasu przetwarzania `state.batch` powyżej 1 s. | Zapisać monotoniczne czasy zerwania WSS, odzyskania transportu, pełnej migawki, zapisu w bazie i renderu panelu. |

Czasy firmware (`millis()`) i zegar serwera (`Date`) mają różne podstawy. Do porównywania między warstwami potrzebne są identyfikatory korelacyjne, synchronizacja zegara urządzenia oraz zapis zarówno czasu ściennego, jak i monotonicznego. Obecne znaczniki czasu pozwalają badać czas sesji, ale nie dają jeszcze wiarygodnego pomiaru każdego pełnego opóźnienia.

## 4.11. Zmienione pliki i wykonane testy

| Pliki | Zmiana |
| --- | --- |
| `hardware/safekeys/src/main.cpp`, `hardware/safekeys/include/secrets.example.h`, `hardware/safekeys/variants/main_v2.cpp`, `.gitignore` | Impulsowe i sekwencyjne sterowanie, timer odcięcia, warunek UID + drzwi, konfiguracja danych dostępowych i CA poza kodem. `main_v2.cpp` jest wariantem archiwalnym i nie jest budowany przez bieżące `platformio.ini`. |
| `software/server/index.js`, `software/server/services/lockerService.js`, `lockerValidation.js`, `returnFlow.js`, `deviceProtocol.js` | Sesje i stany zwrotu, synchronizacja, konflikty, alerty, walidacja skrytki, wymóg klucza urządzenia w produkcji. |
| `software/public/app.js` | Zdarzenia zwrotu, alerty i odświeżenie po odzyskaniu Socket.IO. |
| Główny `package.json`, `software/package.json`, `software/package-lock.json` | Aktualizacja zależności, w tym Nodemailer 10.6.1 i Mongoose 9.13.1, oraz doprecyzowanie wymaganej wersji Node.js. |
| `software/test/deviceProtocol.test.js`, `returnFlow.test.js`, `returnService.test.js`, `README.md`, `docs/RETURN_FLOW.md`, ten raport | Testy kontraktu i przebiegu oraz dokumentacja. |

Wykonano lokalnie: `npm test` — **22/22 zaliczonych** (w tym wykrycie UID, otwarcie/zamknięcie drzwi, usunięcie klucza, anulowanie, niepotwierdzona obecność, wyścig anulowanej komendy, kolizja UID i zgodność timeoutu sesji z poleceniem urządzenia); `npm audit --audit-level=moderate` — **0 wykrytych podatności** po aktualizacji; `pio run -e esp32dev` — **SUCCESS**, RAM 15,7%, flash 87,1%; `node --check` dla zmienionych plików JS oraz `git diff --check` — bez błędów. Testy usług używają atrap modeli; nie uruchomiono MongoDB ani pełnego testu HTTP/WSS z urządzeniem. Wynik audytu zależności jest stanem na dzień wykonania i nie zastępuje oceny konfiguracji systemu.

## 4.12. Sprawdzenia wymagane na fizycznym urządzeniu

1. Zweryfikować dokumentację dokładnego zamka 2728: dopuszczalną długość impulsu, cykl pracy, prąd rozruchowy, polaryzację i skuteczność 500 ms; dopiero wtedy ustawić właściwy czas. Zmierzyć prąd całego układu przy pojedynczym i seryjnym otwieraniu z rzeczywistym zasilaczem 12 V/2 A.
2. Potwierdzić, że przekaźniki i układ mocy są bezpieczne przy starcie, restarcie, zaniku Wi-Fi, zawieszeniu MCU i awarii timera. Do wymaganej sprzętowej gwarancji odcięcia dodać niezależny ogranicznik impulsu i sprawdzić diody tłumiące przepięcie.
3. Sprawdzić logikę i drgania styków MC-38 na GPIO33/19/23, odczyt UID przez zamknięte drzwi, usunięcie klucza przed zamknięciem oraz sygnalizację LED w każdym stanie.
4. Skonfigurować unikalne dane w `secrets.h`, prawidłowy certyfikat CA i czas NTP; przetestować HTTPS/WSS po wymianie certyfikatu serwera. Wymienić dane ujawnione wcześniej w historii repozytorium.
5. Przeprowadzić próbę z rzeczywistą bazą i panelem: poprawny zwrot, niewłaściwy UID/skrytka, timeout, anulowanie, ponowny skan, wyłączenie sieci w trakcie impulsu i synchronizacja po jej przywróceniu. Osobno zweryfikować przycisk „otwórz wszystkie” i faktyczny odstęp między impulsami.
