import type { InterfaceLang } from '../shared/types';
import { QartuLogo } from '../components/QartuLogo';

interface AboutViewProps {
  lang: InterfaceLang;
}

export function AboutView({ lang }: AboutViewProps) {
  const isKa = lang === 'ka';
  return (
    <div className="mx-auto max-w-[820px] space-y-6 p-6 lg:p-10">
      <div className="flex flex-col items-center rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] px-8 py-12 text-center">
        <QartuLogo size={72} />
        <h1 className="mt-5 font-[var(--font-display)] text-3xl font-bold tracking-tight text-white">
          QartuGame
        </h1>
        <p className="mt-3 text-base font-semibold text-[var(--qg-accent)]">
          Created by Gogson25 — Goga Otarashvili
        </p>
        <p className="mt-1.5 text-sm font-medium text-slate-200">
          Founder &amp; Developer: Gogson25 (გოგა ოთარაშვილი)
        </p>
        <p className="mt-4 max-w-lg text-xs leading-relaxed text-slate-400">
          {isKa
            ? 'პერსონალური Windows დესკტოპ სტუდია Unreal Engine 4 და 5 თამაშების ქართულად სრული, ბუნებრივი ლოკალიზაციისთვის Google Gemini-ს მხარდაჭერით (Ollama — სურვილისამებრ, ოფლაინ რეჟიმისთვის).'
            : 'Personal Windows desktop studio for natural Georgian localization of Unreal Engine 4 & 5 games, powered by Google Gemini with optional local Ollama support.'}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-xs text-slate-400">
          <span className="font-mono text-slate-300">Version 1.0.0</span>
          <span aria-hidden="true">·</span>
          <span>Windows 10 / 11 (x64)</span>
          <span aria-hidden="true">·</span>
          <span>Open-Source Stack</span>
        </div>
      </div>

      <div className="rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6 space-y-3 text-xs text-slate-300">
        <h2 className="text-sm font-semibold text-white">
          {isKa ? 'ლიცენზიები და მადლობა' : 'Licenses & Credits'}
        </h2>
        <p>
          {isKa
            ? 'QartuGame აგებულია Electron, React, TypeScript, Vite, Tailwind CSS, SQLite, Lucide Icons და Google Gemini (@google/genai) ტექნოლოგიებზე.'
            : 'Built with Electron, React, TypeScript, Vite, Tailwind CSS, SQLite, Lucide Icons, and Google Gemini (@google/genai).'}
        </p>
        <div className="grid gap-2 pt-2 text-[11px] text-slate-400 sm:grid-cols-2">
          <div>· Google Gemini (@google/genai) — Primary AI Engine</div>
          <div>· React / Vite / Tailwind CSS — MIT License</div>
          <div>· Lucide Icons — ISC License</div>
          <div>· RePak — MIT / Apache-2.0 (external adapter)</div>
          <div>· Retoc — MIT (external adapter)</div>
          <div>· UnrealLocres — MIT (external adapter)</div>
          <div>· CUE4Parse — Apache-2.0 (QartuUeHelper)</div>
          <div>· UAssetAPI — MIT (QartuUeHelper)</div>
          <div>· Noto Sans / Serif Georgian — SIL OFL 1.1</div>
          <div>· Ollama — MIT (optional local fallback)</div>
        </div>
      </div>
    </div>
  );
}
