import React, { useRef, useState } from 'react';
import { AlertTriangle, Download, FileAudio2, Mic, Square, Upload } from 'lucide-react';
import type { AudioAsset, GameProject, InterfaceLang, SubtitleCue } from '../shared/types';
import { parseSubtitles, serializeSubtitles } from '../shared/parsers/textFormats';
import { triggerFileDownload } from '../shared/fileFormats';

interface AudioViewProps {
  lang: InterfaceLang;
  isDesktop?: boolean;
  project: GameProject | null;
  audioAssets: AudioAsset[];
  subtitles: SubtitleCue[];
  onUpdateAudio: (id: string, patch: Partial<AudioAsset>) => void;
  onReplaceSubtitles: (cues: SubtitleCue[]) => void;
}

const SRT_TS_REGEX = /^\d{2}:\d{2}:\d{2}[.,]\d{3}$/;

export function AudioView({
  lang,
  isDesktop = false,
  project,
  audioAssets,
  subtitles,
  onUpdateAudio,
  onReplaceSubtitles,
}: AudioViewProps) {
  const isKa = lang === 'ka';
  const [tab, setTab] = useState<'subtitles' | 'audio'>('subtitles');
  const [selectedId, setSelectedId] = useState<string>(audioAssets[0]?.id ?? '');
  const [recording, setRecording] = useState(false);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [subMsg, setSubMsg] = useState<string | null>(null);
  const [convertFormat, setConvertFormat] = useState<'wav' | 'ogg' | 'mp3'>('wav');
  const [audioMsg, setAudioMsg] = useState<string | null>(null);
  const [audioErr, setAudioErr] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const activeClip = audioAssets.find((a) => a.id === selectedId) ?? audioAssets[0] ?? null;

  const handleImportSubtitles = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const format = file.name.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt';
    const content = await file.text();
    const cues = parseSubtitles(content, format);
    if (cues.length === 0) {
      setSubMsg(isKa ? 'ფაილში სუბტიტრების დროითი ბლოკები ვერ მოიძებნა.' : 'No valid subtitle cues found in file.');
    } else {
      onReplaceSubtitles(cues);
      setSubMsg(
        isKa
          ? `იმპორტირებულია ${cues.length} სუბტიტრის ხაზი (${format.toUpperCase()}).`
          : `Imported ${cues.length} subtitle cues (${format.toUpperCase()}).`,
      );
    }
    ev.target.value = '';
  };

  const handleUpdateCue = (id: string, patch: Partial<SubtitleCue>) => {
    onReplaceSubtitles(subtitles.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const invalidTimestamps = subtitles.filter(
    (c) => !SRT_TS_REGEX.test(c.startTime) || !SRT_TS_REGEX.test(c.endTime),
  );

  const toggleRecording = async () => {
    setMicError(null);
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      mr.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        setRecordedUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((tr) => tr.stop());
        if (activeClip) {
          onUpdateAudio(activeClip.id, { status: 'recorded', takesCount: activeClip.takesCount + 1 });
        }
      };
      mr.start();
      recorderRef.current = mr;
      setRecording(true);
    } catch {
      setMicError(isKa ? 'მიკროფონზე წვდომა არ არის ნებადართული.' : 'Microphone permission denied or unavailable.');
    }
  };

  const handleFfmpegConvert = async () => {
    if (!isDesktop || !window.qartuAPI) return;
    setAudioErr(null);
    setAudioMsg(null);
    const picked = await window.qartuAPI.selectFiles([
      { name: 'Audio Files', extensions: ['wav', 'ogg', 'mp3', 'flac', 'webm', 'm4a'] },
    ]);
    const inputPath = picked[0];
    if (!inputPath) return;

    const outDir = await window.qartuAPI.selectOutputDirectory();
    if (!outDir) return;

    const baseName = inputPath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || 'converted_audio';
    const sep = outDir.includes('\\') ? '\\' : '/';
    const outputPath = `${outDir}${sep}${baseName}_ka.${convertFormat}`;

    setConverting(true);
    try {
      const res = await window.qartuAPI.runFfmpegConvert({
        inputPath,
        outputPath,
        format: convertFormat,
        jobId: `ffmpeg_${Date.now()}`,
      });
      if (!res.ok) {
        setAudioErr(
          res.error ||
            (isKa
              ? 'FFmpeg კონვერტაცია ვერ შესრულდა. შეამოწმეთ FFmpeg ინსტალაცია Setup / Tools ცენტრში.'
              : 'FFmpeg conversion failed. Verify FFmpeg is installed in Dependencies / Tools.'),
        );
      } else {
        setAudioMsg(
          isKa ? `აუდიო ფაილი გადაკონვერტირდა: ${outputPath}` : `Audio converted successfully: ${outputPath}`,
        );
      }
    } catch (err) {
      setAudioErr(err instanceof Error ? err.message : 'FFmpeg failed.');
    } finally {
      setConverting(false);
    }
  };

  const handleExportScriptsCsv = () => {
    const escCsv = (s: string) => `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    const rows = ['fileName,internalPath,system,status,takesCount,originalTranscript,georgianScript'];
    for (const a of audioAssets) {
      rows.push(
        [a.fileName, a.internalPath, a.system, a.status, String(a.takesCount), a.originalTranscript, a.georgianScript]
          .map(escCsv)
          .join(','),
      );
    }
    triggerFileDownload(
      `${(project?.name ?? 'audio_scripts').replace(/\s+/g, '_')}_audio_ka.csv`,
      `\uFEFF${rows.join('\n')}`,
      'text/csv;charset=utf-8',
    );
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">{isKa ? 'სუბტიტრები და აუდიო' : 'Subtitles & Audio Studio'}</h1>
          <p className="mt-1 text-xs text-slate-400">
            {project ? `${project.name} · ` : ''}
            {isKa
              ? 'რეალური .srt / .vtt იმპორტი, თარგმნა, ტაიმკოდების ვალიდაცია, FFmpeg კონვერტაცია და ექსპორტი.'
              : 'Real .srt / .vtt import, Georgian editing, timestamp validation, FFmpeg conversion, and export.'}
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] p-1">
          <button
            onClick={() => setTab('subtitles')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${tab === 'subtitles' ? 'bg-[var(--qg-elevated)] text-white' : 'text-slate-400 hover:text-white'}`}
          >
            {isKa ? `სუბტიტრები (${subtitles.length})` : `Subtitles (${subtitles.length})`}
          </button>
          <button
            onClick={() => setTab('audio')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${tab === 'audio' ? 'bg-[var(--qg-elevated)] text-white' : 'text-slate-400 hover:text-white'}`}
          >
            {isKa ? `აუდიო (${audioAssets.length})` : `Audio (${audioAssets.length})`}
          </button>
        </div>
      </div>

      {tab === 'subtitles' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4">
            <label className="flex cursor-pointer items-center gap-2 rounded-lg bg-[var(--qg-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)]">
              <Upload className="h-3.5 w-3.5" />
              <span>{isKa ? '.srt / .vtt იმპორტი' : 'Import .srt / .vtt'}</span>
              <input type="file" accept=".srt,.vtt" className="hidden" onChange={(e) => void handleImportSubtitles(e)} />
            </label>
            <button
              disabled={subtitles.length === 0}
              onClick={() =>
                triggerFileDownload(
                  `${(project?.name ?? 'subtitles').replace(/\s+/g, '_')}_ka.srt`,
                  serializeSubtitles(subtitles, 'srt'),
                  'text/plain;charset=utf-8',
                )
              }
              className="flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export SRT</span>
            </button>
            <button
              disabled={subtitles.length === 0}
              onClick={() =>
                triggerFileDownload(
                  `${(project?.name ?? 'subtitles').replace(/\s+/g, '_')}_ka.vtt`,
                  serializeSubtitles(subtitles, 'vtt'),
                  'text/vtt;charset=utf-8',
                )
              }
              className="flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export VTT</span>
            </button>
          </div>

          {subMsg && (
            <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-4 py-2.5 text-xs text-slate-200">
              {subMsg}
            </div>
          )}

          {invalidTimestamps.length > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>
                {isKa
                  ? `${invalidTimestamps.length} სტრიქონს აქვს არასტანდარტული ტაიმკოდი (ფორმატი: 00:00:01,000).`
                  : `${invalidTimestamps.length} cue(s) have non-standard timestamps (expected HH:MM:SS,mmm).`}
              </span>
            </div>
          )}

          {subtitles.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--qg-border)] bg-[var(--qg-rail)] p-12 text-center text-xs text-slate-400">
              {isKa
                ? 'სუბტიტრები არ არის ჩატვირთული. ატვირთე .srt ან .vtt ფაილი ზემოთ.'
                : 'No subtitle cues loaded yet. Import a real .srt or .vtt file above.'}
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--qg-border)] bg-[var(--qg-canvas)] text-[11px] uppercase text-slate-400">
                  <tr>
                    <th className="w-12 px-3 py-2.5">#</th>
                    <th className="w-52 px-3 py-2.5">{isKa ? 'დრო' : 'Timestamps'}</th>
                    <th className="w-32 px-3 py-2.5">{isKa ? 'მოსაუბრე' : 'Speaker'}</th>
                    <th className="px-3 py-2.5">{isKa ? 'ორიგინალი' : 'Original'}</th>
                    <th className="px-3 py-2.5">{isKa ? 'ქართული' : 'Georgian'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--qg-elevated)]">
                  {subtitles.map((cue) => (
                    <tr key={cue.id} className="align-top hover:bg-[var(--qg-rail)]">
                      <td className="px-3 py-3 font-mono text-slate-500 tabular-nums">{cue.index}</td>
                      <td className="px-3 py-3 space-y-1">
                        <input
                          value={cue.startTime}
                          onChange={(e) => handleUpdateCue(cue.id, { startTime: e.target.value })}
                          className={`w-full rounded border bg-[var(--qg-canvas)] px-2 py-1 font-mono text-[11px] text-slate-200 ${
                            SRT_TS_REGEX.test(cue.startTime) ? 'border-[var(--qg-border)]' : 'border-red-500/60'
                          }`}
                        />
                        <input
                          value={cue.endTime}
                          onChange={(e) => handleUpdateCue(cue.id, { endTime: e.target.value })}
                          className={`w-full rounded border bg-[var(--qg-canvas)] px-2 py-1 font-mono text-[11px] text-slate-200 ${
                            SRT_TS_REGEX.test(cue.endTime) ? 'border-[var(--qg-border)]' : 'border-red-500/60'
                          }`}
                        />
                      </td>
                      <td className="px-3 py-3">
                        <input
                          value={cue.speaker ?? ''}
                          onChange={(e) => handleUpdateCue(cue.id, { speaker: e.target.value || undefined })}
                          placeholder="—"
                          className="w-full rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-xs text-slate-200"
                        />
                      </td>
                      <td className="px-3 py-3 text-slate-300 whitespace-pre-wrap">{cue.originalText}</td>
                      <td className="px-3 py-3">
                        <textarea
                          rows={2}
                          value={cue.translatedText}
                          onChange={(e) => handleUpdateCue(cue.id, { translatedText: e.target.value })}
                          placeholder={isKa ? 'ჩაწერე ქართული სუბტიტრი…' : 'Enter Georgian subtitle…'}
                          className="w-full rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 py-1 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'audio' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-4">
            {isDesktop && (
              <>
                <select
                  value={convertFormat}
                  onChange={(e) => setConvertFormat(e.target.value as 'wav' | 'ogg' | 'mp3')}
                  className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 py-2 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                >
                  <option value="wav">WAV (PCM 16-bit)</option>
                  <option value="ogg">OGG (Vorbis)</option>
                  <option value="mp3">MP3</option>
                </select>
                <button
                  disabled={converting}
                  onClick={() => void handleFfmpegConvert()}
                  className="flex items-center gap-1.5 rounded-lg bg-[var(--qg-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--qg-accent-contrast)] hover:bg-[var(--qg-accent-hover)] disabled:opacity-40"
                >
                  <FileAudio2 className="h-3.5 w-3.5" />
                  <span>
                    {converting
                      ? isKa ? 'კონვერტაცია...' : 'Converting...'
                      : isKa ? 'FFmpeg აუდიო კონვერტაცია' : 'Convert Audio (FFmpeg)'}
                  </span>
                </button>
              </>
            )}
            <button
              disabled={audioAssets.length === 0}
              onClick={handleExportScriptsCsv}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--qg-border)] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[var(--qg-surface)] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{isKa ? 'სკრიპტების ექსპორტი (.csv)' : 'Export Dub Scripts (.csv)'}</span>
            </button>
          </div>

          {audioMsg && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
              {audioMsg}
            </div>
          )}
          {audioErr && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
              {audioErr}
            </div>
          )}

          {audioAssets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--qg-border)] bg-[var(--qg-rail)] p-12 text-center text-xs text-slate-400">
              {isKa
                ? 'ამ პროექტში აუდიო კლიპები არ არის იმპორტირებული. (ტექსტური პაჩის აგებას აუდიო არ სჭირდება.)'
                : 'No audio clips imported for this project. (Text-only patches do not require audio.)'}
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
              <div className="overflow-hidden rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)]">
                <div className="border-b border-[var(--qg-border)] bg-[var(--qg-canvas)] px-4 py-3 text-xs font-semibold text-slate-300">
                  {isKa ? `აუდიო კლიპები (${audioAssets.length})` : `Audio Clips (${audioAssets.length})`}
                </div>
                <div className="divide-y divide-[var(--qg-elevated)]">
                  {audioAssets.map((clip) => (
                    <button
                      key={clip.id}
                      onClick={() => setSelectedId(clip.id)}
                      className={`block w-full px-4 py-3 text-left transition-colors ${
                        activeClip?.id === clip.id ? 'bg-[var(--qg-surface)]' : 'hover:bg-[var(--qg-rail)]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="truncate font-mono text-white">{clip.fileName}</span>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">{clip.durationSec}s</span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                        <span>{clip.system}</span>
                        <span className={clip.status === 'recorded' ? 'text-emerald-400' : 'text-slate-400'}>
                          {clip.status} ({clip.takesCount})
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {activeClip && (
                <div className="space-y-4 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-rail)] p-6">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="font-mono text-sm font-semibold text-white">{activeClip.fileName}</h2>
                      <p className="text-xs text-slate-400">{activeClip.internalPath}</p>
                    </div>
                    <select
                      value={activeClip.status}
                      onChange={(e) =>
                        onUpdateAudio(activeClip.id, { status: e.target.value as AudioAsset['status'] })
                      }
                      className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1.5 text-xs text-white focus:border-[var(--qg-accent)] focus:outline-none"
                    >
                      <option value="original">original</option>
                      <option value="script_ready">script_ready</option>
                      <option value="recorded">recorded</option>
                      <option value="reimport_unsupported">reimport_unsupported</option>
                    </select>
                  </div>
                  <textarea
                    rows={3}
                    value={activeClip.georgianScript}
                    onChange={(e) => onUpdateAudio(activeClip.id, { georgianScript: e.target.value })}
                    placeholder={isKa ? 'ქართული გახმოვანების ტექსტი…' : 'Georgian dubbing script…'}
                    className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-sm text-white focus:border-[var(--qg-accent)] focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      onClick={() => void toggleRecording()}
                      className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold ${
                        recording ? 'bg-red-500 text-white' : 'bg-[var(--qg-accent)] text-[var(--qg-accent-contrast)]'
                      }`}
                    >
                      {recording ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                      <span>{recording ? (isKa ? 'გაჩერება' : 'Stop') : (isKa ? 'მიკროფონით ჩაწერა' : 'Record Take')}</span>
                    </button>
                    {recordedUrl && <audio controls src={recordedUrl} className="h-9" />}
                  </div>
                  {micError && <p className="text-xs text-red-400">{micError}</p>}
                  <p className="text-[11px] text-slate-500">
                    {isKa
                      ? 'შენიშვნა: Wwise/FMOD აუდიოს რე-იმპორტს სჭირდება შესაბამისი გარე SDK/კოდერი.'
                      : 'Note: Wwise/FMOD re-import requires compatible external SDK/encoder tools.'}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
