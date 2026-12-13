# Bible Fragment Linker

Wtyczka do Obsidiana do linkowania odniesień biblijnych w notatkach. Potrafi wstawiać pojedynczy link do fragmentu oraz zamieniać **wszystkie** odniesienia w aktywnej nocie na wikilinki do plików z tekstem Biblii (Biblia Tysiąclecia).

Wersja: **1.1.0**.

## Spis treści

- [Wymagania](#wymagania)
- [Instalacja](#instalacja)
- [Komendy](#komendy)
- [Ustawienia](#ustawienia)
- [Obsługiwane formaty odniesień](#obsługiwane-formaty-odniesień)
- [Jak powstają linki i fragmenty](#jak-powstają-linki-i-fragmenty)
- [Kopia zapasowa i przywracanie zmian](#kopia-zapasowa-i-przywracanie-zmian)
- [Czego wtyczka nie zmienia](#czego-wtyczka-nie-zmienia)
- [Testy](#testy)
- [Uwagi przed publikacją](#uwagi-przed-publikacją)

## Wymagania

- Obsidian (wersja 1.0.0 lub nowsza).
- W vaultcie katalog z plikami rozdziałów, domyślnie `Bible_notes`:
  - pliki nazwane `<skrót> <rozdział>.md`, np. `Mt 1.md`, `1Kor 1.md`, `Łk 22.md`;
  - wersety w pliku jako nagłówki szóstego poziomu: `###### **Mt 1,2**`.
- Katalog na fragmenty, domyślnie `Bible_notes/Bible_Fragments`. Wtyczka utworzy go, jeśli go nie ma.

Nazwy katalogów można zmienić w ustawieniach wtyczki. Wtyczka nie wymaga żadnych zewnętrznych bibliotek ani połączenia z internetem.

## Instalacja

1. Skopiuj do katalogu `<vault>/.obsidian/plugins/bible-fragment-linker/`:
   - `main.js`
   - `manifest.json`
   - `styles.css`
   - `data.json` (opcjonalnie — bez niego wtyczka użyje ustawień domyślnych)
   - `LICENSE` (licencja GPL-3.0; opcjonalnie dla działania wtyczki)
2. Uruchom ponownie Obsidiana.
3. Otwórz **Ustawienia → Wtyczki społeczności** i włącz **Bible Fragment Linker**.

Aktualizacja: wystarczy nadpisać powyższe pliki nowymi wersjami i zrestartować Obsidiana. `data.json` zawiera ustawienia użytkownika — przy aktualizacji jego nie nadpisuj, chyba że chcesz przywrócić wartości domyślne.

## Komendy

Wszystkie komendy są dostępne przez `Ctrl+P` (paleta poleceń). Można też przypisać im własne skróty klawiszowe.

| Komenda | Co robi |
| --- | --- |
| **Insert Bible fragment link** | Otwiera okno wyboru odniesienia i wstawia gotowy wikilink w miejscu kursora. Jeśli fragment nie istnieje, zostaje utworzony lub dopisany do pliku fragmentów. |
| **Ensure Bible fragment (no insert)** | Jak wyżej, ale tylko przygotowuje link/fragment — nic nie wstawia do notatki. |
| **Link all Bible references in active note** | Zamienia wszystkie rozpoznane odniesienia w całej aktywnej notatce. Przed zmianą — domyślnie — zapisuje kopię zapasową. |
| **Restore note from last backup** | Przywraca treść aktywnej notatki z ostatniej kopii i usuwa fragmenty dopisane przez tę zamianę (po potwierdzeniu w oknie dialogowym). Fragmenty, które istniały wcześniej, zostają nienaruszone. |

Po masowej zamianie w prawym dolnym rogu pojawia się podsumowanie: liczba pojedynczych wersetów, fragmentów, nowych i dopisanych fragmentów, linków do rozdziałów, zakresów wielorozdziałowych oraz pominięć. Szczegóły pominięć są zapisywane w konsoli deweloperskiej Obsidiana.

## Ustawienia

| Ustawienie | Domyślnie | Opis |
| --- | --- | --- |
| Katalog źródeł | `Bible_notes` | Skąd brać treść wersetów. |
| Katalog notatek | `Bible_notes` | Używany w linkach do pojedynczych wersetów i w sekcji `Ref:` fragmentu. |
| Katalog fragmentów | `Bible_notes/Bible_Fragments` | Gdzie zapisywać i szukać fragmentów. |
| Dziedziczenie księgi po średniku | włączone | W łańcuchu `(Mt 1,2-3; 3,5-6; J 3,2; 5,10)` odnośniki bez skrótu dostają księgę poprzednika. Po wyłączeniu pozostają bez zmian. |
| Domyślna księga | pusta | Księga używana dla gołych odnośników (`4,21`) i zapisów `w. 19`. Gdy pusta, są one pomijane. |
| Separator zakresów wielorozdziałowych | `" → "` | Czym rozdzielać linki powstałe z zakresu `Łk 22,14–23,56`. |
| Kopia zapasowa przed zamianą | włączona | Zapisuje poprzednią treść notatki i listę nowych fragmentów przed każdą masową zamianą. |
| Liczba kopii zapasowych na notatkę | `1` | 1–10 kopii na notatkę. Przy `1` jest dokładnie jedna kopia i jeden cache na notatkę; wyższa wartość zachowuje starsze wersje w plikach `.bak.2`, `.bak.3` itd. |

## Obsługiwane formaty odniesień

| W notatce | Efekt |
| --- | --- |
| `Mt 1,2` | Link do wersetu w pliku `Bible_notes/Mt 1.md`: `[[Bible_notes/Mt 1#**Mt 1,2**\|Mt 1,2]]` |
| `1 Kor 1,1-3.7-8` | Link do fragmentu nieciągłego w `Bible_Fragments/1 Kor 1.md` |
| `J 3,2-5`, `Łk 1,1–4`, `Mk 1,2—3` | Zakresy z dowolną pauzą (`-`, `–`, `—`) |
| `Mt 1,1n` | Werset 1 do końca rozdziału |
| `Łk 1,5b`, `Rz 41,49a` | Sufiks wersetu zachowany w nazwie linku |
| `Łk 22,14–23,56` | Kilka linków rozdzielonych separatorem: fragment w rozdziale 22 → link do rozdziału 23 |
| `(Mt 1,2-3; 3,5-6; J 3,2; 5,10)` | Dziedziczenie księgi w łańcuchu po średniku |
| `w. 19`, `werset 19`, `w. 19, 21` | Linki w księdze domyślnej, z numerem rozdziału wyznaczonym przez bieżący nagłówek/rozdział notatki |
| `4,21`, `12,1` | Goły odnośnik — tylko gdy rozpoznano księgę z poprzednika lub ustawiono księgę domyślną |
| `| Mt 1,2 |` (dowolny wiersz tabeli) | Link z escapowaną kreską `\|`, dzięki czemu tabela się nie rozjedzie. Konwersja dotyczy wszystkich wierszy tabeli, nie tylko oznaczonych `NT:` / `ST:`. |

Wszystkie powyższe formy są rozpoznawane niezależnie od wielkości liter w nazwie księgi. Skróty z numerem (`1 Kor`, `1Kor`, `2 Tm`) są traktowane jako ten sam klucz księgi.

## Jak powstają linki i fragmenty

- **Pojedynczy werset** (`Mt 1,2`) → bezpośredni link do nagłówka w pliku rozdziału. Wtyczka sprawdza, czy taki werset istnieje w źródle.
- **Zakres / kilka wersetów** → link do fragmentu w `<katalog fragmentów>/<Księga> <rozdział>.md` z kotwicą `**<Księga> <rozdział>,<spec>**`.
- Jeśli fragment już istnieje (nagłówek `### **...**`), link jest tylko tworzony — plik nie jest zmieniany.
- Jeśli nagłówka brak, jest dopisywany na koniec pliku. Jeśli pliku fragmentów nie ma, wtyczka go tworzy.
- Treść fragmentu jest kopiowana z pliku rozdziału: nagłówki `###### **<Księga> <rozdział>,<werset>**`, tekst wersetu (bez przypisów) oraz na końcu `Ref:` z linkiem do rozdziału.
- **Zakres wielorozdziałowy** → pierwsza część staje się fragmentem w pierwszym rozdziale, środkowe rozdziały (jeśli są) dostają linki do całych rozdziałów, ostatnia część staje się fragmentem albo linkiem do całego rozdziału, gdy kończy się na ostatnim wersecie. Części łączy separator z ustawień.
- Fragmenty zapisywane są przy użyciu nazw z polskimi znakami (np. `Łk 22.md`), zgodnie z plikami źródłowymi.

Jeśli w źródle brakuje pliku rozdziału albo któregoś wersetu, dane odniesienie jest pomijane — pozostałe są zamieniane normalnie.

## Czego wtyczka nie zmienia

Dla bezpieczeństwa masowa zamiana pomija:

- istniejące wikilinki `[[...]]` i linki Markdown `[tekst](url)`,
- kod w backtickach,
- nagłówki (`# ...`) — w tym spis treści na początku notatki,
- odniesienia z nieistniejącą księgą/rozdziałem/wersetem oraz błędnie sformułowane zakresy.

Wiersze tabeli **nie są** wyłączone z konwersji — odniesienia w każdym wierszu są linkowane, a `|` w linku poprzedzane jest `\`. Wiersz separatora (`| --- | --- |`) nie zawiera odniesień, więc pozostaje bez zmian.

Operacja jest idempotentna: drugie uruchomienie na tej samej notatce nie zmienia już nic.

## Kopia zapasowa i przywracanie zmian

To nie jest tylko „cofnięcie tekstu notatki”. `Ctrl+Z` w Obsidianie przywraca notatkę, ale zostawia w `Bible_Fragments` fragmenty dopisane przez wtyczkę — z czasem mogłyby się mnożyć nieużywane wpisy. Dlatego kopia zapasowa zawiera też **cache zmian w plikach fragmentów**.

- Przed masową zamianą (gdy przełącznik jest włączony) zapisywana jest kopia aktywnej notatki jako `<nazwa notatki>.md.bak` — np. `test.md` → `test.md.bak` — w tym samym katalogu.
- Wraz z kopią zapisywany jest cache: lista **nowo utworzonych plików fragmentów** (z ich treścią) oraz **dopisanych nagłówków** do istniejących plików (treść przed i po dopisaniu). Cache jest tworzony od nowa przy każdej zamianie — dla jednej notatki jest jedna kopia i jeden cache w domyślnym ustawieniu (`Liczba kopii zapasowych na notatkę = 1`). Nie ma więc sytuacji, w której nie wiadomo, ile kopii jest przechowywanych.
- Ustawienie „Liczba kopii zapasowych na notatkę” pozwala przechować 1–10 kopii. Starsze zapisywane są jako `.bak.2`, `.bak.3`, …, a przy powrocie do `1` nadmiarowe pliki są usuwane. Każda kopia ma przypisany swój cache.
- Jeśli utworzenie kopii się nie powiedzie (np. brak uprawnień do zapisu), **zmiany w notatce nie są nakładane**.
- Komenda **Restore note from last backup** działa dla aktywnej notatki, która ma zapisaną kopię. Po potwierdzeniu w modalu:
  1. przywracana jest treść notatki z kopii,
  2. usuwane są pliki fragmentów utworzone przez tę zamianę,
  3. cofane są nagłówki dopisane do już istniejących plików fragmentów.
- Fragmenty, które istniały przed zamianą, pozostają nienaruszone. Jeśli użytkownik zmodyfikował nowy fragment po zamianie, wtyczka **nie usuwa go** i raportuje pominięcie w powiadomieniu — chroni to przed utratą własnej pracy.
- Sama kopia nie jest usuwana po przywróceniu — można przywrócić ponownie. Ponowna zamiana tej samej notatki nadpisuje kopię i cache (lub dodaje nowy slot historii, jeśli ustawiono > 1).
- Wyłączenie przełącznika „Kopia zapasowa przed zamianą” powoduje, że zamiana odbywa się bez tworzenia nowej kopii; wcześniej zapisana kopia pozostaje dostępna do przywrócenia.

## Testy

Testy nie wymagają Obsidiana — ładują `main.js` z prostym mockiem modułu `obsidian` i wirtualnym vaultem zbudowanym z prawdziwych plików `Bible_notes`.

Z katalogu głównego repozytorium:

```bash
node --check plugins/bible-fragment-linker/main.js
node kopie_z_tmp/test_plugin_mass_link.js
node kopie_z_tmp/smoke_plugin_mass_link.js
```

- `test_plugin_mass_link.js` — testy jednostkowe: sigla, fragmenty nieciągłe, pauzy, sufiksy, zakresy wielorozdziałowe, dziedziczenie księgi, `w. N`, tabele, ochrona istniejących linków, idempotencja, rejestracja komend oraz backup/restore.
- `smoke_plugin_mass_link.js` — test na realnym pliku `test.md`; wynik zapisuje do `kopie_z_tmp/plugin_mass_smoke_out.md` i nie modyfikuje plików źródłowych na dysku. Część komunikatów o pominięciach to błędne odniesienia obecne w tekście źródłowym, nie błędy wtyczki.

## Uwagi przed publikacją

- **Domyślna księga:** zostaw pustą, jeśli notatki zawierają gołe liczby niebiblijne (numery stron, „Józef Flawiusz, Wojna żydowska, III, 463, 506, 516”). Po ustawieniu np. `Łk` takie liczby mogą zostać błędnie zlinkowane jako wersety Łukasza. Włączenie księgi domyślnej jest potrzebne tylko do konwersji `4,21` i `w. 19`.
- **Apokryfy i księgi z niestandardową numeracją** (np. `Pwt 25`, `J 5`, `Dz 15` w używanym materiale) mogą mieć brakujące wersety — wtedy odniesienia są pomijane i raportowane w konsoli. To świadoma ochrona przed tworzeniem pustych fragmentów.
- **Licencja:** GPL-3.0. Pełny tekst znajduje się w pliku `LICENSE` w katalogu wtyczki. Przed opublikowaniem na GitHubie warto jeszcze dodać plik `.gitignore` wykluczający katalog `.obsidian/` i pliki `*.md.bak*`.
- Pliki `data.json` i `styles.css` są częścią wtyczki; `data.json` przechowuje ustawienia domyślne, historię kopii i cache fragmentów (`backupHistory`, `lastBackup`).
