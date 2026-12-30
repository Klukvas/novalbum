# DRAFT: Polityka prywatności

> **DRAFT / PROJEKT.** To nie jest porada prawna. Nie publikować i nie podłączać do serwisu bez weryfikacji prawnika i zgody właściciela.

Wersja 0.2. Obowiązuje od: {date}.

**Kim jesteśmy.** {entity}, {address}, {contact}. Dla danych konta jesteśmy administratorem. Dla treści albumu administratorem jest fotograf, a my podmiotem przetwarzającym.

| Dane | Cel | Podstawa | Okres |
|---|---|---|---|
| Konto fotografa: nazwa, e-mail, kraj, skrót hasła | świadczenie usługi | umowa | do usunięcia konta + 30 dni |
| Zdjęcia i filmy w albumie | galeria | umowa z fotografem; podstawę wobec osób na zdjęciach określa fotograf | do usunięcia albumu |
| Gość: losowy identyfikator w cookie, imię (domyślnie gotowe, np. „Wesoła wydra”, albo własne; własne jest obowiązkowe, gdy fotograf wyłączy gotowe imiona), wybrane zwierzątko do awatara | podpis komentarzy i zdjęć, usuwanie własnych, dla pary: pokazanie zdjęć jednego gościa | uzasadniony interes | do usunięcia albumu |
| Życzenia głosowe | przekazanie parze | uzasadniony interes | do usunięcia przez gościa lub parę albo usunięcia albumu |
| E-mail gościa | wiadomość „zdjęcia gotowe” | zgoda | do wypisania się lub usunięcia albumu |
| Adres IP | ochrona przed nadużyciami | uzasadniony interes | w licznikach do 1 godziny; do liczenia odwiedzin tylko skrót, 90 dni, nie zapisujemy w logach |
| Odwiedziny strony publicznej: jej adres (z parametrów tylko znaczniki kampanii `utm_*`), strona odsyłająca (tylko domena), czas, a z połączenia adres IP i ciąg identyfikujący przeglądarkę (User-Agent) | liczenie odwiedzin za pomocą Metrilark | uzasadniony interes | pojedyncze wpisy do 13 miesięcy, podsumowania do 25 miesięcy; adresu IP i pełnego ciągu przeglądarki nie zapisuje |
| Twarze: wycinki i wzorce | wyszukiwanie po twarzy | wyraźna zgoda | do wyłączenia wyszukiwania lub usunięcia albumu |
| Selfie | jedno wyszukanie | wyraźna zgoda | usuwane natychmiast |
| Zapytanie o sesję | przekazanie fotografowi | zgoda | do usunięcia przez fotografa |

**Komu przekazujemy.** netcup GmbH (serwery; Niemcy, Austria lub Holandia), Cloudflare (zdjęcia i filmy, kopie zapasowe, ochrona formularzy; magazyn w jurysdykcji UE, dostarczanie globalne), Brevo (wiadomości; Francja, UE), Creem (płatności, Merchant of Record), Sentry (błędy techniczne), Metrilark (liczenie odwiedzin stron publicznych). Danych nie sprzedajemy. Przekazywanie poza EOG: standardowe klauzule umowne.

**Cookie i podobna pamięć.** Tylko to, czego serwis potrzebuje do działania. Nie ma cookie reklamowych ani analitycznych, więc zgoda nie jest potrzebna; serwis raz pokazuje krótką informację.

| Nazwa | Gdzie | Cel | Okres |
|---|---|---|---|
| `sid` | cookie | sesja fotografa | 60 dni |
| `g_<token>` | cookie | identyfikator gościa w jednym albumie | 365 dni |
| `p_<token>` | cookie | potwierdzenie, że PIN albumu został podany | 90 dni |
| `locale`, `theme` | cookie | wybrany język i motyw | 1 rok |
| `fav:*`, `searched:*`, `subscribed:*` | pamięć przeglądarki (localStorage) | w albumie: ulubione, wyszukiwanie po twarzy już było, subskrypcja „zdjęcia gotowe” | do wyczyszczenia w przeglądarce |
| `moved:*`, `card` | pamięć przeglądarki (localStorage) | w studiu: raport importu zamknięty, ostatni wzór karty | do wyczyszczenia w przeglądarce |
| `cookie-note`, `cookie-note-visits` | pamięć przeglądarki (localStorage) | ta informacja została zamknięta (drugi klucz: jej wersja, która wspomina o liczeniu odwiedzin) | do wyczyszczenia w przeglądarce |
| `album-uploads`, `studio-uploads` | baza przeglądarki (IndexedDB) | niedokończone przesyłanie gości i fotografa, żeby zamknięta karta mogła je dokończyć | do końca przesyłania lub wyczyszczenia |

**Liczenie odwiedzin.** Na publicznych stronach serwisu (strona główna, blog, artykuły, teksty prawne) liczymy odwiedziny za pomocą Metrilark. Przy każdej liczonej stronie Metrilark otrzymuje jej adres, domenę strony odsyłającej, czas, a z połączenia Twój adres IP i ciąg identyfikujący przeglądarkę (User-Agent). Nie zapisuje adresu IP, pełnego ciągu przeglądarki ani pełnego adresu poprzedniej strony. Zapisuje nazwę przeglądarki i systemu z główną wersją, typ urządzenia oraz dzienny skrót adresu IP i ciągu przeglądarki. Do skrótu służy losowy klucz, który jest niszczony najpóźniej około godziny po końcu doby. Metrilark otrzymuje też, jak długo strona była otwarta: milisekundy do ukrycia lub zamknięcia karty albo otwarcia następnej liczonej strony, łącznie z czasem na nieliczonych stronach serwisu otwartych z niej. Liczenie nie ustawia cookie, nie korzysta z pamięci przeglądarki, nie ustala lokalizacji i nie nadaje identyfikatora użytkownika. Nie działa w albumach, w pokazie slajdów na ekran, w studiu, przy logowaniu i rejestracji ani na własnych domenach fotografów, a gdy przeglądarka wysyła Do Not Track lub Global Privacy Control, nie działa wcale.

**Ochrona formularzy.** Gdy jest włączona, pierwsza czynność gościa w albumie ładuje Cloudflare Turnstile z challenges.cloudflare.com, aby odróżnić ludzi od botów. Cloudflare otrzymuje dane techniczne przeglądarki potrzebne do tej kontroli. Strony bez kontroli go nie ładują.

**Lokalizację i numery seryjne aparatu** usuwamy ze zdjęć gości przy dodawaniu. Podglądy nie zawierają metadanych.

**Treści nielegalne.** Formularz „Zgłoś nielegalną treść” na dole strony. Podglądy sprawdza automatyczne narzędzie wykrywające materiały przedstawiające seksualne wykorzystywanie dzieci.

**Twoje prawa.** Dostęp, sprostowanie, usunięcie, przeniesienie, ograniczenie, sprzeciw, wycofanie zgody, skarga. Napisz na {contact}, odpowiadamy w ciągu 30 dni. Gość może sam usunąć swoje zdjęcia i komentarze z tego samego urządzenia.

**Dzieci.** Usługa nie jest przeznaczona dla dzieci. Wyszukiwanie po twarzy jest niedostępne poniżej 16 lat.
