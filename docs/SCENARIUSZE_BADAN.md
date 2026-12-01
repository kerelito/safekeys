# Badania prototypu SafeKeys — instrukcja operatora

## Przed rozpoczęciem

1. Sprawdź dopuszczalny impuls zamka 2728 dla zastosowanego zasilania. W konfiguracji jest obecnie 500 ms; nie wykonuj prób otwierania przed potwierdzeniem tej wartości. Diagnostyka nie uruchamia zamków sama.
2. Użyj serwera i firmware z obsługą telemetrii badawczej, skonfigurowanym kluczem urządzenia oraz działającym MongoDB. Sprawdź w panelu połączenie ESP32, heartbeat, RSSI i wersje. Lokalne zmiany w repozytorium trzeba osobno wdrożyć; sama kompilacja nie zmienia urządzenia.
3. Przygotuj co najmniej dwa oznaczone przedmioty RFID A i B, uprawniony i nieuprawniony znacznik użytkownika, skrytkę przypisaną A, konta `operator`, `admin` i `viewer` oraz przeglądarkę otwartą na **Diagnostyka → Badania prototypu**. Przed próbami Z01–Z06 A ma być wydany (`CHECKED_OUT`), mieć przypisaną skrytkę i nie być odczytywany w skrytce. Po każdej próbie przywróć ten stan, jeśli następny scenariusz go wymaga.
4. Wybierz **Rzeczywisty prototyp**, wpisz wersję firmware oraz warunki badania: zasilanie, konfigurację skrytek, sieć, odległość od AP, stanowisko, przyrządy i obciążenie. Kliknij **Rozpocznij sesję**. Właściwą sesję wybierzesz ponownie po odświeżeniu strony lub restarcie serwera.

## Jak zapisać zaliczony scenariusz

Dla **każdego** ID z tabeli niżej otwórz scenariusz w sekcji **Testy funkcjonalne** i kliknij **Rozpocznij próbę** *przed* wykonaniem kroków. Wykonaj je zwykłą ścieżką systemu. W polu **Rzeczywista obserwacja** wpisz faktyczny stan, identyfikator skrytki, wynik pozytywny i negatywny oraz ewentualny identyfikator sesji zwrotu. Nie wpisuj UID, kodów, haseł ani klucza API. Wybierz **Zaliczony** wyłącznie po spełnieniu całego oczekiwanego wyniku. Dla scenariuszy z kolumną „Fizycznie” zaznacz **Potwierdzam obserwację fizyczną** dopiero po obejrzeniu urządzenia. Kliknij **Zapisz wynik** i sprawdź w nagłówku scenariusza „zaliczony” oraz zapis próby w tabeli. ACK, stan programu lub samo polecenie nie dowodzą fizycznego otwarcia. Jeśli dowód jest niepełny, wybierz „nierozstrzygnięty”; przy rozbieżności „niezaliczony”. Kolejną próbę zacznij osobno, zachowując poprzednią.

| ID | Konkretne kroki i warunek zaliczenia | Fizycznie |
|---|---|---|
| **W01** | W zwykłym panelu otwórz skrytkę S1 pojedynczym poleceniem. Obejrzyj, czy jej zamek rzeczywiście zadziałał, a pozostałe nie. Powtórz świadomie i osobno dla S2 i S3, zapisując kolejność i wynik każdej. Zaliczenie: właściwy zamek zadziałał po każdym poleceniu, bez niezamówionego wysterowania. | Tak |
| **W02** | Przyłóż uprawniony znacznik do czytnika master; sprawdź na urządzeniu gotowość wyboru i wybierz dozwoloną skrytkę. Zakończ wybór, przyłóż nieuprawniony znacznik i spróbuj analogicznego wyboru. Zaliczenie: pierwszy daje dostęp tylko do dozwolonej skrytki, drugi jest odrzucony. | Tak |
| **W03** | Zanotuj stan klucza A w skrytce i panelu. Wyjmij A, poczekaj na stabilny odczyt, porównaj panel; włóż A z powrotem i porównaj ponownie. Zaliczenie: obie zmiany są widoczne i zgadzają się z rzeczywistą obecnością klucza. | Tak |
| **W04** | Wygeneruj ważny kod standardową funkcją. Wpisz go na klawiaturze urządzenia i obejrzyj zadziałanie właściwego zamka. Wpisz ten sam kod drugi raz; potem sprawdź *inny* kod po upływie jego ważności. Zaliczenie: pierwsze użycie działa, ponowne i wygasłe są odrzucone, bez impulsu zamka. Nie zapisuj kodów w obserwacji. | Tak |
| **W05** | Zanotuj początkowy stan kontaktronu. Otwórz drzwi wybranej skrytki i sprawdź panel; zamknij je i sprawdź panel oraz log. Zaliczenie: oba przejścia odpowiadają rzeczywistemu położeniu drzwi i zostały zapisane. | Tak |
| **W06** | Obejrzyj LED w stanie spoczynku. Wywołaj zwykłymi operacjami stan poprawny, ostrzegawczy i błędny, np. poprawny klucz, brak klucza i obcy znacznik. Zanotuj dla właściwego segmentu kolor i sposób świecenia. Zaliczenie: stan poprawny jest zielony, ostrzegawczy żółty, błędny czerwony; otwarte drzwi powodują miganie, a nieznany znacznik czerwone pulsowanie. Uwzględnij chwilowe efekty nakładane przez firmware. | Tak |
| **W07** | Sprawdź bieżący heartbeat, RSSI i połączenie WebSocket. Wykonaj bezpieczną zmianę stanu drzwi lub klucza i sprawdź, czy serwer ją odebrał. Podczas osobnej dozwolonej operacji sprawdź doręczenie polecenia i ACK. Zaliczenie: stan oraz potwierdzenie pojawiają się na serwerze i odnoszą się do właściwego urządzenia. | Nie |
| **W08** | Zaloguj się kolejno jako `operator`, `admin`, `viewer`. Operator: wykonaj dozwoloną operację; admin: sprawdź funkcję administracyjną; viewer: sprawdź podgląd. Jako viewer spróbuj operacji zapisu zarówno w UI, jak i przez API, np. `POST /open-locker`; jako operator spróbuj administracji kontami. Zaliczenie: dozwolone operacje działają, zabronione zwracają 403 i niczego nie uruchamiają. Zapisz role, działanie i kod odpowiedzi, bez danych logowania. | Nie |
| **W09** | Zanotuj czas i ID próby. Wykonaj jedną zwykłą operację, np. zmianę stanu drzwi, autoryzację lub zwrot. Odszukaj jej wpis w dzienniku i porównaj typ, wynik, czas oraz kolejność. Zaliczenie: zdarzenie jest zapisane i odpowiada tej operacji. | Nie |
| **W10** | Przy włączonym ESP32 i działającej przeglądarce zanotuj stany skrytek. Odłącz **tylko Wi‑Fi ESP32** (nie zasilanie), poczekaj na wykrycie utraty łączności, zmień bezpiecznie stan drzwi lub klucza, przywróć Wi‑Fi. Zaliczenie: po ponownym uzyskaniu IP i pełnej synchronizacji panel pokazuje bieżący stan fizyczny wszystkich skrytek; zapisz stan przed i po. | Tak |
| **Z01** | Przygotuj A jako wydany (`CHECKED_OUT`) z przypisaną skrytką. Przyłóż jego znacznik do master readera. Sprawdź w **Zwroty** nowe ID sesji i właściwą skrytkę; obejrzyj zadziałanie jej zamka. Zaliczenie: powstaje sesja zwrotu i fizycznie wysterowany jest właściwy zamek. | Tak |
| **Z02** | Rozpocznij zwrot A. Otwórz drzwi, włóż A do właściwej skrytki i sprawdź, że zwrot nadal trwa. W **osobnej próbie** rozpocznij zwrot A i zamknij drzwi bez A; sprawdź ponownie. Zaliczenie: żaden z pojedynczych warunków nie daje `COMPLETED`. Po każdej próbie przywróć poprawny stan, nie pozostawiaj obcego klucza. | Tak |
| **Z03** | Rozpocznij zwrot A. Otwórz wskazane drzwi, włóż A tak, aby czytnik skrytki widział właściwy UID, następnie zamknij drzwi. Zaliczenie: **Zwroty** pokazuje `COMPLETED`, przedmiot ma `IN_LOCKER`, a panel skrytki zgadza się z fizycznym stanem. | Tak |
| **Z04** | Rozpocznij zwrot A, włóż oznaczony B do wskazanej skrytki. Sprawdź konflikt/błąd w panelu i brak `COMPLETED` dla A; usuń B i odtwórz stan stanowiska. Zaliczenie: niezgodność jest wykryta i A nie zostaje zaliczony jako zwrócony. | Tak |
| **Z05** | Rozpocznij zwrot A, zanotuj ID, nie wkładaj A i poczekaj do `EXPIRED` (domyślnie ok. 120 s, zależnie od konfiguracji). Zbliż A ponownie, zanotuj nowe ID, dokończ zwrot jak Z03. Zaliczenie: ID są różne, pierwsza sesja pozostaje wygasła, druga kończy się `COMPLETED`. | Tak |
| **Z06** | Rozpocznij zwrot A, zanotuj ID. Użyj **Zwroty → Anuluj** dla tej sesji; potwierdź `CANCELLED`. Zbliż A ponownie, zanotuj nowe ID, dokończ zwrot jak Z03. Zaliczenie: ID są różne, pierwsza sesja pozostaje anulowana, druga kończy się `COMPLETED`. | Tak |

## Sześć serii czasowych

Test funkcjonalny „zaliczony” **nie oznacza** automatycznie 10 ważnych pomiarów. W **Pomiary czasów reakcji** wybierz operację i przed następną zwykłą operacją kliknij **Rozpocznij próbę**. Następnie:

1. **Autoryzacja RFID:** przyłóż uprawniony znacznik do czytnika master i poczekaj na gotowość wyboru; wróć do stanu początkowego przed kolejną próbą.
2. **Autoryzacja kodem:** użyj osobnego ważnego kodu jednorazowego dla każdej próby. Każde zatwierdzenie powodujące impuls zamka wykonuj świadomie, bez automatycznej pętli.
3. **Aktualizacja panelu:** przy panelu na pierwszym planie zmień fizycznie stan drzwi lub oznaczonego klucza i poczekaj na widoczny nowy stan. Kolejna próba wymaga następnej rzeczywistej zmiany.
4. **Rozpoczęcie zwrotu:** przygotuj A jako wydany i zeskanuj go na czytniku master; po próbie doprowadź zwrot do końca albo anuluj go, aby następna próba zaczynała się z jednoznacznego stanu.
5. **Zakończenie zwrotu:** rozpocznij nowy zwrot, włóż właściwy klucz, zamknij drzwi i poczekaj na `COMPLETED` w aktywnej przeglądarce. Nie wystarczy samo `completed` na ESP32.
6. **Synchronizacja:** zrób W10 przy każdym powtórzeniu. Zachowaj zasilanie ESP32; kolejne odłączenia sieci wykonuj ręcznie po pełnym zakończeniu poprzedniej synchronizacji.

Po każdej operacji sprawdź w tabeli, czy powstał wiersz i czy licznik **Ważne** wzrósł. Cel to **10 ważnych** dla *każdej* z sześciu serii; kolumna **Wszystkie** obejmuje też próby nieudane, przerwane i nieważne. Jeśli oczekująca próba nie zakończy się, wybierz jej status, wpisz przyczynę i kliknij **Zapisz wynik próby**. Próby z dużą niepewnością lub brakującymi znacznikami zachowaj jako nieważne; nie poprawiaj ich ręcznie na ważne. Szczegóły zegarów i limitów: [Badania prototypu](BADANIA_PROTOTYPU.md).

### Kiedy licznik „Ważne” wzrasta

Wymagana jest aktywna sesja **Rzeczywisty prototyp**, połączone ESP32 z właściwym kluczem urządzenia i zgodnym identyfikatorem jego uruchomienia. „Rozpocznij próbę” rezerwuje wiersz dla następnego zdarzenia; zwykła operacja może również utworzyć go automatycznie. Przycisk nie uruchamia żadnego pomiaru ani zamka.

| Seria | Wymagana para zdarzeń tego samego działania |
|---|---|
| Autoryzacja RFID | ESP32: ustabilizowany odczyt uprawnionego znacznika master → uruchomienie wyboru dostępnej skrytki. Odmowa dostępu lub brak dostępnej skrytki daje próbę nieudaną. |
| Autoryzacja kodem | ESP32: zatwierdzenie ważnego kodu → faktyczne ustawienie GPIO przekaźnika. Kod odrzucony, zajęta weryfikacja lub błąd polecenia daje próbę nieudaną. |
| Aktualizacja panelu | ESP32: ustabilizowana zmiana skrytki z jej numerem i wersją → serwer przyjmuje ten stan → aktywna przeglądarka renderuje tę samą wersję i potwierdza ją po dwóch klatkach. |
| Rozpoczęcie zwrotu | ESP32: ustabilizowany odczyt znacznika wydanego klucza → faktyczne ustawienie GPIO właściwego zamka dla tej sesji. Zgubiona korelacja lub błąd przekaźnika nie daje ważnej próby. |
| Zakończenie zwrotu | ESP32: właściwy klucz jest wykryty w przypisanej skrytce **i** drzwi są zamknięte → serwer kończy tę samą sesję → aktywna przeglądarka renderuje `COMPLETED` po dwóch klatkach. |
| Synchronizacja | ESP32: otrzymuje IP po wcześniejszej utracie Wi‑Fi → serwer przyjmuje pełny batch skrytek z tym samym ID korelacji → aktywna przeglądarka odświeża stany i potwierdza render po dwóch klatkach. |

Trzy pierwsze pomiary lokalne (RFID, kod, rozpoczęcie zwrotu) wymagają dwóch znaczników z **tego samego zegara ESP32**, poprawnej kolejności i czasu 0–3 600 000 ms. Trzy pomiary kończące się w przeglądarce wymagają dodatkowo kompletu znaczników kalibracji ESP32 i przeglądarki. Każdy RTT kalibracji musi być najwyżej 2000 ms, znacznik może czekać najwyżej 120 s na kalibrację, wynik musi być nieujemny i nie większy niż 3 600 000 ms, a suma niepewności musi być najwyżej **±500 ms**. Brak kompletu znaczników przez 180 s oznacza próbę przerwaną. Przeglądarka musi mieć wybraną tę sesję, być widoczna, zalogowana z rolą operatora, administratora lub master oraz odbierać zdarzenia serwera.

Ważny wynik oznacza spełnienie reguł programu, nie dowodzi mechanicznego otwarcia. Podejrzanie długi czas, np. kilkadziesiąt sekund rozpoczęcia zwrotu, trzeba przeanalizować w `raw.csv` nawet wtedy, gdy program oznaczył go jako ważny. Nieudana próba kodu wygasłego albo nieuprawnionego RFID jest prawidłowym wynikiem testu funkcjonalnego, ale **nie jest ważnym pomiarem czasu udanej autoryzacji**.

## Zakończenie i kontrola danych

Zapisz zmierzone napięcie i prąd wraz z miernikiem tylko wtedy, gdy rzeczywiście wykonano pomiar. Sprawdź, czy każdy z 16 scenariuszy ma co najmniej jedną zaliczoną próbę z rzeczywistą obserwacją, a każda seria czasowa ma 10 ważnych wyników. Odśwież stronę, sprawdź zachowanie sesji, zakończ ją i użyj **Eksportuj wyniki badań** dla `raw.csv`, `statistics.csv`, `report.md` i `chart.svg`. Porównaj liczby `Wszystkie`, `Ważne`, `Nieudane`, `Przerwane`, `Nieważne` w panelu, CSV i Markdown. Zachowaj surowy eksport, także próby odrzucone.
