import type { InterfaceLang } from '../shared/types';
import { PageHeader, Panel } from '../components/ui/Primitives';

interface HelpViewProps {
  lang: InterfaceLang;
}

const GUIDE_SECTIONS = [
  {
    titleKa: '1. რეალური ფაილებისა და თამაშის საქაღალდის იმპორტი',
    titleEn: '1. Importing Real Files & Game Folders',
    bodyKa:
      'დააჭირე „თამაშის დამატება“ და აირჩიე თამაშის საქაღალდე ან ცალკეული ფაილი (.locres, .po/.pot, .manifest, .csv, .json, .xml, .ini, .srt, .vtt, .ttf, .otf, .qartuproj.json). ორიგინალი ფაილები არასდროს იცვლება.',
    bodyEn:
      'Click Add Game and select a game folder or standalone files (.locres, .po/.pot, .manifest, .csv, .json, .xml, .ini, .srt, .vtt, .ttf, .otf, .qartuproj.json). Original files are never modified.',
  },
  {
    titleKa: '2. უფასო ლოკალური AI-ის დაყენება (Ollama)',
    titleEn: '2. Setting Up Free Local AI (Ollama)',
    bodyKa:
      'დააყენე Ollama (ollama.com). „AI მოდელები“ განყოფილებაში შეამოწმე კავშირი და ჩამოტვირთე სასურველი მოდელი (მაგ: translategemma:12b ან qwen3:14b), შემდეგ შეადარე ქართული ხარისხი Benchmark-ში.',
    bodyEn:
      'Install Ollama (ollama.com). Open AI Models to verify connectivity, pull candidate models (e.g. translategemma:12b or qwen3:14b), and compare Georgian outputs side-by-side in the Benchmark.',
  },
  {
    titleKa: '3. დაცული ცვლადების ვალიდაცია',
    titleEn: '3. Protected Variable & Markup Safety',
    bodyKa:
      'QartuGame იცავს {PlayerName}, {0}, %s, %d, $VARIABLE, ${VAR}, [KEY], <color=red> და \\n კოდებს. თუ თარგმანში ცვლადი დაიკარგა ან გაორმაგდა, Build უსაფრთხოდ იბლოკება.',
    bodyEn:
      'QartuGame protects {PlayerName}, {0}, %s, %d, $VARIABLE, ${VAR}, [KEY], <color=red>, and \\n tokens. Missing or duplicated tokens block patch compilation safely.',
  },
  {
    titleKa: '4. ქართული ფონტების ბინარული შემოწმება',
    titleEn: '4. Binary Georgian Font Audit',
    bodyKa:
      '„ფონტები“ განყოფილებაში ატვირთე .ttf ან .otf ფაილი. QartuGame კითხულობს SFNT cmap (Format 4/12) ცხრილს და ამოწმებს U+10A0–U+10FF, U+1C90–U+1CBF (მთავრული) და U+2D00–U+2D2F დიაპაზონებს.',
    bodyEn:
      'Upload a .ttf or .otf file in Fonts. QartuGame parses its SFNT cmap (Format 4/12) table and measures real coverage across U+10A0–U+10FF, U+1C90–U+1CBF (Mtavruli), and U+2D00–U+2D2F.',
  },
  {
    titleKa: '5. ტექნიკური შეზღუდვები (.pak / .utoc / .uasset)',
    titleEn: '5. Technical Limitations (.pak / .utoc / .uasset)',
    bodyKa:
      'QartuGame ამუშავებს .locres, .po, .manifest, .csv, .json, .xml, .ini, .srt/.vtt და .ttf/.otf ფაილებს ჩაშენებული პარსერებით. შეკუმშული .pak, UE5 IoStore (.utoc/.ucas) და cooked .uasset კონტეინერებისთვის გამოიყენება RePak, Retoc და ჩაშენებული QartuUeHelper (CUE4Parse + UAssetAPI) Windows დესკტოპ ვერსიაში.',
    bodyEn:
      'QartuGame parses .locres, .po, .manifest, .csv, .json, .xml, .ini, .srt/.vtt, and .ttf/.otf natively. Cooked .pak, UE5 IoStore (.utoc/.ucas), and .uasset archives use RePak, Retoc, and the bundled QartuUeHelper (CUE4Parse + UAssetAPI) in the Windows desktop app.',
  },
];

export function HelpView({ lang }: HelpViewProps) {
  const isKa = lang === 'ka';
  return (
    <div className="mx-auto max-w-[960px] space-y-6 p-6 lg:p-8">
      <PageHeader
        title={isKa ? 'დახმარების ცენტრი' : 'Help Center'}
        subtitle={
          isKa
            ? 'ნაბიჯ-ნაბიჯ გზამკვლევი და პრაქტიკული შეზღუდვები.'
            : 'Step-by-step localization workflow and technical limitations.'
        }
      />

      <Panel className="divide-y divide-[var(--qg-border)] overflow-hidden">
        {GUIDE_SECTIONS.map((s) => (
          <div key={s.titleEn} className="space-y-1.5 p-5">
            <h2 className="text-sm font-semibold text-[var(--qg-text)]">{isKa ? s.titleKa : s.titleEn}</h2>
            <p className="text-xs leading-relaxed text-[var(--qg-text-secondary)]">{isKa ? s.bodyKa : s.bodyEn}</p>
          </div>
        ))}
      </Panel>
    </div>
  );
}
