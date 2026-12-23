# DRAFT: Ocena skutków dla ochrony danych (DPIA), wyszukiwanie po twarzy

> **DRAFT / PROJEKT.** To nie jest porada prawna. Nie publikować i nie podłączać do serwisu bez weryfikacji prawnika i zgody właściciela.

Wersja 0.1. Wypełnia: {administrator lub IOD}. Data: {data}.

## Opis przetwarzania

Po włączeniu przez fotografa usługa znajduje twarze na zdjęciach albumu (YuNet), tworzy wzorce liczbowe (SFace, 128 liczb) i przechowuje je w bazie razem z wycinkami. Gość wysyła selfie, usługa porównuje je ze wzorcami wyłącznie tego albumu. Próg zgodności: podobieństwo cosinusowe ≥ 0,45.

## Niezbędność i proporcjonalność

Alternatywa: ręczne przeglądanie tysięcy zdjęć. Funkcja jest domyślnie wyłączona, ograniczona do jednego albumu, nie wymaga konta, selfie nie jest przechowywane.

| Ryzyko | Prawdopodobieństwo | Skutek | Środki |
|---|---|---|---|
| Wzorzec osoby, która nie wyraziła zgody | wysokie | wysoki | domyślnie wyłączone; informacja na karcie i baner; lista wykluczeń; w UE wyłączone do opinii prawnika |
| Ktoś szuka innej osoby po jej zdjęciu | średnie | wysoki | limit wyszukiwań; tylko album, do którego jest już dostęp; PIN; potwierdzenie zgody dotyczącej własnej twarzy |
| Fałszywe dopasowanie | średnie | średni | próg 0,45; wynik jest tylko podpowiedzią |
| Nierówna dokładność dla różnych grup | średnie | średni | zmierzono tylko na twarzach syntetycznych; przed startem potrzebny test na rzeczywistym zbiorze ze zgodami |
| Wyciek bazy | niskie | wysoki | wzorce odseparowane per album, sieć prywatna, szyfrowane kopie, usuwanie z albumem |
| Dzieci na zdjęciach | wysokie | wysoki | wyszukiwanie niedostępne poniżej 16 lat; rodzice mogą ukryć dziecko przez fotografa |

## Ryzyko szczątkowe

Dla Ukrainy: {ocena}. Dla UE: **wysokie**, dopóki nie rozstrzygnięto podstawy dla wzorców gości bez zgody. Możliwa konieczność uprzednich konsultacji z organem (art. 36).

## Decyzja

☐ Zezwolić ☐ Zezwolić warunkowo ☐ Nie włączać. Podpis: {}
