# Badania prototypu SafeKeys

Szczegółowe czynności dla wszystkich W01–W10 i Z01–Z06 oraz warunek zapisu jako „zaliczony” są w [instrukcji operatora](SCENARIUSZE_BADAN.md).

## Stan gotowości

Moduł, ścieżka telemetrii firmware i panel są przygotowane do badań na urządzeniu. Firmware kompiluje się, a izolowany test integracyjny z MongoDB, serwerem i Chrome zapisuje po 10 ważnych próbach każdego z sześciu rodzajów. Test integracyjny emuluje zdarzenia ESP32; nie potwierdza zachowania czujników, przekaźników ani opóźnień rzeczywistej sieci. Firmware **nie został wgrany na urządzenie**. Pierwsze pomiary fizyczne są konieczne do oceny osiągalnej niepewności i liczby prób odrzuconych.

Przegląd nie daje gwarancji 100% kompletności surowej telemetrii w trudnych warunkach sieciowych: znaczniki badawcze trafiają do kolejki sieciowej ESP32 bez trwałego bufora; pełna kolejka lub nieudane wysłanie mogą zgubić znacznik. Operator powinien po każdej operacji sprawdzić powstanie próby w panelu. Brakującego zdarzenia nie wolno odtwarzać jako rzeczywistego pomiaru. Przed serią docelową należy zweryfikować tę ścieżkę na urządzeniu w warunkach Wi‑Fi stanowiska.

## Instrukcja pełnej sesji fizycznej

1. Potwierdź dopuszczalny impuls zamka 2728 na podstawie dokumentacji elementu i ustawień zasilania. Nie uruchamiaj prób zamka, dopóki ta wartość nie jest potwierdzona. Moduł badań sam nie wysyła impulsów.
2. Po osobnym poleceniu wdrożenia wgraj skompilowany firmware z `hardware/safekeys/src/main.cpp` oraz uruchom serwer z MongoDB. Sprawdź zgodność wersji, klucza urządzenia, boot ID i połączenia WebSocket/HTTPS. Panel powinien pokazywać bieżący heartbeat, RSSI, pamięć i stan czytnika master.
3. Zaloguj się jako `master`, `admin` lub `operator`; konto `viewer` ma podgląd i eksport. Otwórz **Diagnostyka → Badania prototypu**. Wybierz **Rzeczywisty prototyp**. Wpisz warunki: źródło i napięcie zasilania, topologię Wi‑Fi, odległość od punktu dostępowego, konfigurację skrytek, wersję firmware, obciążenie i użyte przyrządy. Rozpocznij sesję.
4. Pozostaw przeglądarkę z aktywnym panelem na pierwszym planie. Dla W01–W10 i Z01–Z06 rozwiń scenariusz, wykonaj wypisane w nim kroki zwykłą ścieżką systemu i zapisz obserwację. Zaznacz potwierdzenie fizyczne tylko po obejrzeniu zamka, drzwi, klucza lub LED. ACK polecenia nie dowodzi otwarcia skrytki.
5. Dla każdego z sześciu czasów wykonaj **co najmniej 10 ważnych prób**. Panel pokazuje licznik `ważne / 10` i osobno wszystkie próby. Operacje są mierzone automatycznie. Przycisk **Rozpocznij próbę** pozwala przypisać następną operację do zaplanowanej próby; nie uruchamia urządzenia. Jeśli próba nie zakończy się poprawnie, zapisz lub sprawdź status `failed`, `interrupted` albo `invalid` wraz z przyczyną. Nie powtarzaj impulsów automatycznie.
6. Dla napięcia i prądu użyj miernika, wpisz odczyt i model przyrządu. Konfigurowany czas impulsu jest wartością programową, a nie pomiarem fizycznym. Dla pomiaru poboru prądu podaj warunki pracy i zakres miernika.
7. Sprawdź tabelę prób i niepewności. Jeżeli seria ma mniej niż 10 ważnych wyników, wykonuj kolejne świadome próby, zachowując wyniki odrzucone. Odśwież stronę lub uruchom ponownie serwer i potwierdź, że sesja oraz próby są dostępne. Zakończ sesję.
8. Kliknij **Eksportuj wyniki badań** i pobierz `raw.csv`, `statistics.csv`, `report.md`, `chart.svg`. W raporcie znajdziesz wersje, warunki, wszystkie scenariusze i próby; CSV surowe zachowaj jako załącznik do rozdziału 5. Porównaj liczby w panelu z `statistics.csv` i tabelą Markdown.

## Punkty i jednostki pomiaru

| ID | Początek | Koniec | Zegar i korelacja |
|---|---|---|---|
| `rfid_auth` | Ustabilizowany odczyt znacznika w czytniku master | Wyświetlenie gotowości wyboru skrytki na ESP32 | Dwa znaczniki `esp_timer_get_time()` z tym samym boot ID i losowym ID korelacji |
| `code_auth` | Zatwierdzenie 4 cyfr na klawiaturze | Faktyczne wysterowanie GPIO przekaźnika | Ten sam zegar ESP32 i ID; jeżeli przekaźnik oczekuje w kolejce, koniec jest rejestrowany dopiero przy wysterowaniu |
| `panel_update` | Ustabilizowana zmiana stanu skrytki wykryta przez ESP32 | Aktualizacja widoku WWW po dwóch klatkach `requestAnimationFrame` dla tej samej wersji skrytki | Zegar ESP32 i `performance.now()` przeglądarki mapowane na monotoniczny zegar procesu serwera; korelacja `skrytka:wersja` |
| `return_start` | Ustabilizowany odczyt znacznika klucza w czytniku master | Faktyczne wysterowanie GPIO właściwego zamka | Ten sam zegar ESP32 i ID korelacji |
| `return_finish` | Stwierdzenie obu warunków zwrotu na ESP32 | Wyświetlenie stanu `COMPLETED` w panelu po dwóch klatkach | Dwa skalibrowane zegary, ID sesji zwrotu |
| `sync` | Otrzymanie adresu IP po utracie Wi‑Fi na ESP32 | Odświeżenie widoku po zaakceptowaniu pełnego batcha stanów skrytek i dwóch klatkach | Dwa skalibrowane zegary, ID korelacji odzyskania sieci przekazane w batchu |

Wszystkie czasy i niepewności są w **milisekundach**. Firmware pobiera znaczniki z `esp_timer_get_time()` (rozdzielczość 0,001 ms). Serwer używa `performance.now()` do mapowania zdarzeń i `process.hrtime.bigint()` do osobnych czasów obsługi żądań. Przeglądarka używa `performance.now()`. Daty UTC służą do identyfikacji i kolejności prób, nie do odejmowania między urządzeniami.

W firmware `v4.1-research-telemetry` połączenie TCP/TLS dla znacznika ESP32 jest zestawiane **przed** `t0` kalibracji. Jego koszt nie należy do RTT kalibracyjnego; wiek zdarzenia nadal zwiększa składnik dryftu. Wynik weryfikacji znacznika RFID jest wysyłany przed poleceniem zwrotu, aby impuls zamka został skorelowany z właściwym skanem. Starsze próby z niepewnością przekraczającą limit lub z czasem rozpoczęcia zwrotu obejmującym następny skan pozostają w danych surowych i nie należy ich przepisywać na wyniki ważne.

Pole `pingMs` w starszych migawkach urządzenia oznaczało całkowity czas ostatniego żądania heartbeat, mogący obejmować TLS. Nie jest samodzielnym pomiarem opóźnienia sieci. W starszym firmware `masterReaderPresent` oznaczało obecność znacznika przy czytniku, a nie sprawność samego czytnika. Od `v4.1` firmware przekazuje osobno `masterReaderPresent` (sprawność czytnika) i `masterReaderHasCard` (obecność znacznika); dla starych sesji panel pokazuje brak danych o sprawności.

### Kalibracja i niepewność

Dla zdarzeń między urządzeniami klient wysyła znacznik `t0`, serwer zapisuje `t1` po przyjęciu i `t2` przed odpowiedzią, a klient zapisuje `t3` po jej odebraniu. Przesunięcie zegara klienta względem serwera jest szacowane jako `((t1 − t0) + (t2 − t3)) / 2`. Czas zdarzenia jest mapowany na serwerowy zegar monotoniczny przy użyciu tego przesunięcia. Nie odejmuje się bezpośrednio wartości z dwóch niesynchronizowanych zegarów.

Niepewność pojedynczego mapowania obejmuje połowę RTT po odjęciu czasu obsługi serwera, przyjęty limit dryftu 1000 ppm od zdarzenia do kalibracji oraz rozdzielczość znacznika (0,001 ms ESP32, 1 ms przeglądarka). Niepewności początku i końca są dodawane. Wynik między urządzeniami jest ważny, jeśli komplet znaczników pochodzi z bieżącego procesu serwera, RTT kalibracji nie przekracza 2000 ms, opóźnienie zdarzenie–kalibracja nie przekracza 120 s, wynik jest nieujemny, a łączna niepewność nie przekracza 500 ms. Próba bez kompletu danych zostaje przerwana po 180 s. Restart serwera w trakcie próby unieważnia wspólną podstawę czasu.

To oszacowanie zakłada, że opóźnienia w obu kierunkach mieszczą się w zmierzonym RTT, a dryft zegarów w przyjętym limicie. Przed interpretacją różnic rzędu pojedynczych milisekund sprawdź te założenia na urządzeniu i w danej sieci. Stanowisko pomiarowe może uzyskać większą niepewność; raport pokazuje ją przy każdej próbie i osobno w statystykach.

## Trwałość, dane i bezpieczeństwo

Sesje, próby, zdarzenia i znaczniki są zapisane w MongoDB. Każda próba ma ID, ID korelacji, daty, źródło, status, surowe znaczniki i przyczynę niepowodzenia. Statystyki obejmują tylko próby `valid`; `total` obejmuje wszystkie. Odchylenie standardowe jest populacyjne. Sesje `physical`, `simulation` i `automated` są oddzielone; telemetria urządzenia jest przypisywana wyłącznie do aktywnej sesji fizycznej. Kody i UID są redagowane w dowodach diagnostycznych. Dostęp do zapisów panelu wymaga dotychczasowych ról; endpointy urządzenia wymagają istniejącego klucza `x-device-key`. Moduł badawczy nie omija uprawnień i nie steruje przekaźnikami.

Eksport surowy zawiera również próby nieudane, przerwane i nieważne oraz szczegóły kalibracji `t0–t3`, RTT, przesunięcia i niepewności. `statistics.csv` i tabela raportu Markdown używają tej samej funkcji obliczeniowej co panel. `chart.svg` przedstawia średnie ważnych czasów. Programowy czas impulsu i ACK polecenia są opisane osobno; nie są dowodem fizycznego zadziałania.

## Weryfikacja programowa

- `cd software && npm test` — testy jednostkowe, w tym obliczenia niepewności i zgodności eksportu.
- `cd software && npm run test:integration` — lokalna, izolowana MongoDB w pamięci, serwer i Chrome. Test wysyła emulowaną telemetrię ESP32, wykonuje standardowe przesłanie stanu i zakończenie zwrotu, sprawdza po 10 ważnych prób każdego rodzaju, eksporty oraz trwałość po restarcie serwera. Ten test nie jest badaniem fizycznym.
- `cd hardware/safekeys && pio run -e esp32dev` — kompilacja firmware bez wgrywania go na ESP32.
