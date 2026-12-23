# The reading library

One text (or one part of a series) a file. `npm run build` checks every file and turns them into `docs/library/`.

    title: Der Schlüssel
    title_en: The key
    level: A1
    kind: mystery          (everyday, hospital, mystery, classic, knowledge, letter, funny)
    series: Das Haus       (only for a text in parts; then also part: 1, and file names end in -01, -02 …)
    series_en: The house
    author / year / translator / adapted / source: only for classics
    intro: one English line about it
    ---
    Der erste Satz. || The first sentence.
    Der zweite Satz. || The second sentence.

    A blank line starts a new paragraph.
    ==words==
    der Schlüssel, - | key
    ==questions==
    ? Was fehlt?
    * der Schlüssel
    - das Geld
    ! Im zweiten Satz steht es.
    ==note==
    One line about the grammar in it.

Rules: only our own texts, or works whose authors and translators died more than 70 years ago (name the source and the year). A second
person reads every text for German, level and facts before it goes in. The part before the first `-` in a file name is its pack.

`words.tsv` is the word help behind a tapped word: `form<TAB>base form|meaning`, the form in small letters without umlaut dots.
