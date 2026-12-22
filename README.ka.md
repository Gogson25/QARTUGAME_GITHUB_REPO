# QartuGame — ქართული სახელმძღვანელო

**Created by Gogson25 — გოგა ოთარაშვილის მიერ**  
**Founder & Developer: Gogson25 (გოგა ოთარაშვილი)**

**QartuGame** არის უფასო, ლოკალური Windows დესკტოპ სტუდია Unreal Engine 4 და Unreal Engine 5 თამაშების ქართულად სრული, ბუნებრივი ლოკალიზაციისთვის.

## რეალური შესაძლებლობები

- **ჩაშენებული პარსერები**: Unreal `.locres` (v0–v3 კითხვა, Compact v1 UTF-16LE ჩაწერა), `.ttf`/`.otf` SFNT `cmap` (მხედრული/მთავრული/ნუსხური), `.po`/`.pot`, `.manifest`, `.json`, `.xml`, `.ini`, მრავალხაზიანი `.csv`, `.srt`/`.vtt` სუბტიტრები.
- **უფასო ლოკალური AI (Ollama)**: რეალური კავშირის შემოწმება, მოდელების ჩამოტვირთვა/წაშლა, კანდიდატები (`translategemma:12b`, `translategemma:27b`, `qwen3:14b`, `qwen3:30b`) და ქართული Benchmark.
- **ცვლადების დაცვა და QA**: `{PlayerName}`, `{0}`, `%s`, `%02d`, `$VARIABLE`, `${VAR}`, `[KEY]`, `<tag>...</>`, `\n`, კირილიცას გაჟონვისა და ლექსიკონის შემოწმება.
- **უსაფრთხო აგება და აღდგენა**: SHA-256 სარეზერვო მანიფესტი, დადასტურებული დაყენება და ერთი ღილაკით ორიგინალის აღდგენა.
- **არქივების მკვლევარი (.pak / .utoc / .ucas)**: მრავალ-GB არქივების პირდაპირი წაკითხვა დისკიდან (`RePak` / `Retoc`), 100k+ ჩანაწერის გვერდებად ჩვენება, შერჩევითი/სრული ამოღება დისკის თავისუფალი ადგილის შემოწმებით და `.pak` შეფუთვა.
- **დამოკიდებულებების მენეჯერი**: ოფიციალური ღია კოდის ინსტრუმენტები (`trumank/repak`, `trumank/retoc`, `akintos/UnrealLocres`, `rm-NoobInCoding/UassetLocalize`, `BtbN/FFmpeg-Builds` LGPL) ინსტალირდება `%LOCALAPPDATA%\QartuGame\tools\` საქაღალდეში SHA-256 შემოწმებით და რეალური ბინარული ტესტით (Oodle DLL ავტომატურად არასდროს იწერება).

## ბრძანებები

```bash
npm install
npm run dev            # ვებ სტუდია (Vite)
npm run dev:desktop    # Electron დესკტოპ აპლიკაცია
npm run generate:icon  # Windows build/icon.ico გენერაცია
npm run test           # ავტომატური ტესტები
npm run build          # React რენდერერის ბილდი
npm run build:electron # Electron ბექენდის ბილდი
npm run dist:win       # QartuGame-Setup.exe (Windows)
npm run dist:portable  # QartuGame-Portable.exe (Windows)
```

Windows ინსტალერის ავტომატური ბილდი გაწერილია `.github/workflows/build-windows.yml`-ში.
