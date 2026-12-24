import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWaveform,
  Download,
  FileAudio2,
  Mic,
  Pause,
  Play,
  Scissors,
  Square,
  Subtitles,
  Upload,
} from 'lucide-react';
import type { AudioAsset, GameProject, InterfaceLang, SubtitleCue } from '../shared/types';
import { parseSubtitles, serializeSubtitles } from '../shared/parsers/textFormats';
import { triggerFileDownload } from '../shared/fileFormats';
import {
  Button,
  EmptyState,
  InlineNotice,
  PageHeader,
  Panel,
  SearchInput,
  SegmentedControl,
  Select,
  StatusText,
} from '../components/ui/Primitives';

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

function buildFallbackPeaks(seedText: string, barCount = 72): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const peaks: number[] = [];
  for (let i = 0; i < barCount; i++) {
    hash ^= (i + 1) * 0x9e3779b9;
    hash = Math.imul(hash, 16777619);
    const norm = ((hash >>> 0) % 1000) / 1000;
    const envelope = Math.sin(((i + 0.5) / barCount) * Math.PI);
    peaks.push(Math.max(0.1, Math.min(0.96, 0.16 + norm * 0.68 * (0.45 + 0.55 * envelope))));
  }
  return peaks;
}

function formatClock(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs.toFixed(1)}`;
}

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
  const [tab, setTab] = useState<'subtitles' | 'audio'>(() =>
    audioAssets.length > 0 && subtitles.length === 0 ? 'audio' : 'subtitles',
  );
  const [selectedId, setSelectedId] = useState<string>(audioAssets[0]?.id ?? '');
  const [clipSearch, setClipSearch] = useState('');
  const [clipStatusFilter, setClipStatusFilter] = useState<'all' | AudioAsset['status']>('all');
  const [subSearch, setSubSearch] = useState('');

  // Studio playback, recording & waveform state
  const [recording, setRecording] = useState(false);
  const [takeUrls, setTakeUrls] = useState<Record<string, { url: string; fileName?: string }>>({});
  const [decodedPeaks, setDecodedPeaks] = useState<Record<string, number[]>>({});
  const [trimRange, setTrimRange] = useState<{ startPct: number; endPct: number }>({ startPct: 0, endPct: 100 });
  const [playing, setPlaying] = useState(false);
  const [playProgressPct, setPlayProgressPct] = useState(0);
  const [audioDurationSec, setAudioDurationSec] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  const [subMsg, setSubMsg] = useState<string | null>(null);
  const [convertFormat, setConvertFormat] = useState<'wav' | 'ogg' | 'mp3'>('wav');
  const [audioMsg, setAudioMsg] = useState<string | null>(null);
  const [audioErr, setAudioErr] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const localAudioInputRef = useRef<HTMLInputElement | null>(null);

  const filteredClips = useMemo(() => {
    const q = clipSearch.trim().toLowerCase();
    return audioAssets.filter((clip) => {
      if (clipStatusFilter !== 'all' && clip.status !== clipStatusFilter) return false;
      if (!q) return true;
      return (
        clip.fileName.toLowerCase().includes(q) ||
        clip.internalPath.toLowerCase().includes(q) ||
        (clip.speaker ?? '').toLowerCase().includes(q) ||
        clip.originalTranscript.toLowerCase().includes(q) ||
        clip.georgianScript.toLowerCase().includes(q)
      );
    });
  }, [audioAssets, clipSearch, clipStatusFilter]);

  const activeClip = useMemo(
    () => filteredClips.find((a) => a.id === selectedId) ?? audioAssets.find((a) => a.id === selectedId) ?? filteredClips[0] ?? audioAssets[0] ?? null,
    [filteredClips, audioAssets, selectedId],
  );

  const filteredSubtitles = useMemo(() => {
    const q = subSearch.trim().toLowerCase();
    if (!q) return subtitles;
    return subtitles.filter(
      (c) =>
        c.originalText.toLowerCase().includes(q) ||
        c.translatedText.toLowerCase().includes(q) ||
        (c.speaker ?? '').toLowerCase().includes(q),
    );
  }, [subtitles, subSearch]);

  const activeTake = activeClip ? takeUrls[activeClip.id] ?? null : null;
  const activePeaks = useMemo(() => {
    if (!activeClip) return [];
    return decodedPeaks[activeClip.id] ?? buildFallbackPeaks(`${activeClip.id}:${activeClip.fileName}`);
  }, [activeClip, decodedPeaks]);

  const effectiveDuration = audioDurationSec > 0 ? audioDurationSec : activeClip?.durationSec ?? 0;
  const trimStartSec = (effectiveDuration * trimRange.startPct) / 100;
  const trimEndSec = (effectiveDuration * trimRange.endPct) / 100;

  useEffect(() => {
    setPlaying(false);
    setPlayProgressPct(0);
    setAudioDurationSec(activeClip?.durationSec ?? 0);
    setTrimRange({ startPct: 0, endPct: 100 });
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
  }, [activeClip?.id, activeClip?.durationSec]);

  const decodeAudioWaveform = async (clipId: string, blobOrFile: Blob) => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const buffer = await ctx.decodeAudioData(await blobOrFile.arrayBuffer());
      const channel = buffer.getChannelData(0);
      const bars = 72;
      const step = Math.max(1, Math.floor(channel.length / bars));
      const peaks: number[] = [];
      for (let i = 0; i < bars; i++) {
        let maxVal = 0;
        const start = i * step;
        const end = Math.min(channel.length, start + step);
        for (let j = start; j < end; j++) {
          const v = Math.abs(channel[j]);
          if (v > maxVal) maxVal = v;
        }
        peaks.push(Math.max(0.08, Math.min(1, maxVal)));
      }
      setDecodedPeaks((prev) => ({ ...prev, [clipId]: peaks }));
      if (buffer.duration > 0) {
        setAudioDurationSec(buffer.duration);
      }
      void ctx.close();
    } catch {
      // Fallback waveform remains active if codec cannot decode in browser
    }
  };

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
    if (!activeClip) return;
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
        const url = URL.createObjectURL(blob);
        setTakeUrls((prev) => ({
          ...prev,
          [activeClip.id]: { url, fileName: `mic_take_${activeClip.takesCount + 1}.webm` },
        }));
        void decodeAudioWaveform(activeClip.id, blob);
        stream.getTracks().forEach((tr) => tr.stop());
        onUpdateAudio(activeClip.id, { status: 'recorded', takesCount: activeClip.takesCount + 1 });
      };
      mr.start();
      recorderRef.current = mr;
      setRecording(true);
    } catch {
      setMicError(isKa ? 'მიკროფონზე წვდომა არ არის ნებადართული.' : 'Microphone permission denied or unavailable.');
    }
  };

  const handleAttachLocalAudio = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file || !activeClip) return;
    const url = URL.createObjectURL(file);
    setTakeUrls((prev) => ({ ...prev, [activeClip.id]: { url, fileName: file.name } }));
    await decodeAudioWaveform(activeClip.id, file);
    onUpdateAudio(activeClip.id, { status: 'recorded', takesCount: activeClip.takesCount + 1 });
    setAudioMsg(
      isKa ? `ჩანაცვლების აუდიო ჩაიტვირთა: ${file.name}` : `Loaded replacement audio for preview: ${file.name}`,
    );
    ev.target.value = '';
  };

  const togglePlayback = () => {
    const el = audioElRef.current;
    if (!el || !activeTake) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      if (effectiveDuration > 0 && (el.currentTime < trimStartSec || el.currentTime >= trimEndSec)) {
        el.currentTime = trimStartSec;
      }
      void el.play();
      setPlaying(true);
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
              ? 'FFmpeg კონვერტაცია ვერ შესრულდა. შეამოწმეთ FFmpeg ინსტალაცია Tools ცენტრში.'
              : 'FFmpeg conversion failed. Verify FFmpeg is installed in Tools & Dependencies.'),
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

  const linkedCue = useMemo(() => {
    if (!activeClip || subtitles.length === 0) return null;
    return (
      subtitles.find((s) => activeClip.linkedStringId && s.id === activeClip.linkedStringId) ??
      subtitles.find((s) => activeClip.speaker && s.speaker?.toLowerCase() === activeClip.speaker.toLowerCase()) ??
      null
    );
  }, [activeClip, subtitles]);

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-6 lg:p-8">
      <PageHeader
        title={isKa ? 'აუდიო და სუბტიტრების სტუდია' : 'Audio & Subtitles Studio'}
        subtitle={
          project
            ? `${project.name} · ${
                isKa
                  ? 'სუბტიტრების (.srt / .vtt) თარგმნა, ტაიმკოდების შემოწმება, ხმის ჩაწერა, ტალღური ანალიზი და FFmpeg კონვერტაცია.'
                  : 'Real .srt / .vtt subtitle editing, timestamp validation, voiceover take recording, waveform inspection, and FFmpeg conversion.'
              }`
            : isKa
              ? 'აირჩიეთ პროექტი სუბტიტრებსა და აუდიო კლიპებზე სამუშაოდ.'
              : 'Select or import a project to manage subtitles and dialogue audio cues.'
        }
        actions={
          <SegmentedControl
            value={tab}
            onChange={setTab}
            options={[
              {
                id: 'subtitles',
                label: isKa ? 'სუბტიტრები' : 'Subtitles',
                count: subtitles.length,
                icon: <Subtitles className="h-3.5 w-3.5" />,
              },
              {
                id: 'audio',
                label: isKa ? 'აუდიო DAW' : 'Audio Studio',
                count: audioAssets.length,
                icon: <AudioWaveform className="h-3.5 w-3.5" />,
              },
            ]}
          />
        }
      />

      {tab === 'subtitles' && (
        <div className="space-y-4">
          <Panel className="flex flex-wrap items-center justify-between gap-3 p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <label className="qg-btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap">
                <Upload className="h-3.5 w-3.5" />
                <span>{isKa ? '.srt / .vtt იმპორტი' : 'Import .srt / .vtt'}</span>
                <input type="file" accept=".srt,.vtt" className="hidden" onChange={(e) => void handleImportSubtitles(e)} />
              </label>
              <Button
                size="sm"
                variant="secondary"
                disabled={subtitles.length === 0}
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={() =>
                  triggerFileDownload(
                    `${(project?.name ?? 'subtitles').replace(/\s+/g, '_')}_ka.srt`,
                    serializeSubtitles(subtitles, 'srt'),
                    'text/plain;charset=utf-8',
                  )
                }
              >
                Export SRT
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={subtitles.length === 0}
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={() =>
                  triggerFileDownload(
                    `${(project?.name ?? 'subtitles').replace(/\s+/g, '_')}_ka.vtt`,
                    serializeSubtitles(subtitles, 'vtt'),
                    'text/vtt;charset=utf-8',
                  )
                }
              >
                Export VTT
              </Button>
            </div>
            {subtitles.length > 0 && (
              <SearchInput
                value={subSearch}
                onChange={(e) => setSubSearch(e.target.value)}
                onClear={() => setSubSearch('')}
                placeholder={isKa ? 'სუბტიტრებში ძებნა…' : 'Search subtitles or speaker…'}
                className="w-full sm:w-64"
              />
            )}
          </Panel>

          {subMsg && <InlineNotice tone="success">{subMsg}</InlineNotice>}

          {invalidTimestamps.length > 0 && (
            <InlineNotice tone="warning">
              {isKa
                ? `${invalidTimestamps.length} სტრიქონს აქვს არასტანდარტული ტაიმკოდი (საჭირო ფორმატი: 00:00:01,000).`
                : `${invalidTimestamps.length} cue(s) have non-standard timestamps (expected HH:MM:SS,mmm).`}
            </InlineNotice>
          )}

          {subtitles.length === 0 ? (
            <EmptyState
              icon={<Subtitles className="h-5 w-5" />}
              title={isKa ? 'სუბტიტრები არ არის ჩატვირთული' : 'No subtitle cues loaded'}
              description={
                isKa
                  ? 'ატვირთეთ რეალური .srt ან .vtt ფაილი ზემოდან ტაიმკოდების და ქართული სუბტიტრების რედაქტირებისთვის.'
                  : 'Import an .srt or .vtt file above to inspect timestamps, speakers, and translate cues into Georgian.'
              }
            />
          ) : (
            <Panel className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--qg-border)] bg-[var(--qg-rail)] text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                    <tr>
                      <th className="w-12 px-3 py-2.5">#</th>
                      <th className="w-52 px-3 py-2.5">{isKa ? 'ტაიმკოდები' : 'Timestamps'}</th>
                      <th className="w-36 px-3 py-2.5">{isKa ? 'მოსაუბრე' : 'Speaker'}</th>
                      <th className="px-3 py-2.5">{isKa ? 'ორიგინალი' : 'Original'}</th>
                      <th className="px-3 py-2.5">{isKa ? 'ქართული თარგმანი' : 'Georgian'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--qg-border)]/70">
                    {filteredSubtitles.map((cue) => (
                      <tr key={cue.id} className="align-top transition-colors hover:bg-[var(--qg-elevated)]/40">
                        <td className="px-3 py-3 font-mono text-[var(--qg-text-muted)] tabular-nums">{cue.index}</td>
                        <td className="space-y-1 px-3 py-3">
                          <input
                            value={cue.startTime}
                            onChange={(e) => handleUpdateCue(cue.id, { startTime: e.target.value })}
                            className={`h-7 w-full rounded border bg-[var(--qg-canvas)] px-2 font-mono text-[11px] text-[var(--qg-text)] focus:outline-none ${
                              SRT_TS_REGEX.test(cue.startTime)
                                ? 'border-[var(--qg-border)] focus:border-[var(--qg-accent)]'
                                : 'border-[var(--qg-error)]'
                            }`}
                          />
                          <input
                            value={cue.endTime}
                            onChange={(e) => handleUpdateCue(cue.id, { endTime: e.target.value })}
                            className={`h-7 w-full rounded border bg-[var(--qg-canvas)] px-2 font-mono text-[11px] text-[var(--qg-text)] focus:outline-none ${
                              SRT_TS_REGEX.test(cue.endTime)
                                ? 'border-[var(--qg-border)] focus:border-[var(--qg-accent)]'
                                : 'border-[var(--qg-error)]'
                            }`}
                          />
                        </td>
                        <td className="px-3 py-3">
                          <input
                            value={cue.speaker ?? ''}
                            onChange={(e) => handleUpdateCue(cue.id, { speaker: e.target.value || undefined })}
                            placeholder="—"
                            className="h-7 w-full rounded border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2 text-xs text-[var(--qg-text)] focus:border-[var(--qg-accent)] focus:outline-none"
                          />
                        </td>
                        <td className="whitespace-pre-wrap px-3 py-3 text-[var(--qg-text-secondary)]">
                          {cue.originalText}
                        </td>
                        <td className="px-3 py-3">
                          <textarea
                            rows={2}
                            value={cue.translatedText}
                            onChange={(e) => handleUpdateCue(cue.id, { translatedText: e.target.value })}
                            placeholder={isKa ? 'ჩაწერეთ ქართული სუბტიტრი…' : 'Enter Georgian subtitle…'}
                            className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 py-1.5 text-xs text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </div>
      )}

      {tab === 'audio' && (
        <div className="space-y-4">
          <Panel className="flex flex-wrap items-center justify-between gap-3 p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              {isDesktop && (
                <>
                  <Select
                    value={convertFormat}
                    onChange={(e) => setConvertFormat(e.target.value as 'wav' | 'ogg' | 'mp3')}
                  >
                    <option value="wav">WAV (PCM 16-bit)</option>
                    <option value="ogg">OGG (Vorbis)</option>
                    <option value="mp3">MP3</option>
                  </Select>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={converting}
                    leftIcon={<FileAudio2 className="h-3.5 w-3.5" />}
                    onClick={() => void handleFfmpegConvert()}
                  >
                    {converting
                      ? isKa ? 'კონვერტაცია…' : 'Converting…'
                      : isKa ? 'FFmpeg აუდიო კონვერტაცია' : 'Convert Audio (FFmpeg)'}
                  </Button>
                </>
              )}
              <Button
                size="sm"
                variant="secondary"
                disabled={audioAssets.length === 0}
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={handleExportScriptsCsv}
              >
                {isKa ? 'სკრიპტების ექსპორტი (.csv)' : 'Export Dub Scripts (.csv)'}
              </Button>
            </div>
            <div className="text-[11px] tabular-nums text-[var(--qg-text-muted)]">
              {audioAssets.filter((a) => a.status === 'recorded').length} / {audioAssets.length}{' '}
              {isKa ? 'ჩაწერილია' : 'recorded'}
            </div>
          </Panel>

          {audioMsg && <InlineNotice tone="success">{audioMsg}</InlineNotice>}
          {audioErr && <InlineNotice tone="error">{audioErr}</InlineNotice>}
          {micError && <InlineNotice tone="error">{micError}</InlineNotice>}

          {audioAssets.length === 0 ? (
            <EmptyState
              icon={<AudioWaveform className="h-5 w-5" />}
              title={isKa ? 'აუდიო კლიპები არ არის იმპორტირებული' : 'No audio clips imported'}
              description={
                isKa
                  ? 'ტექსტური თარგმანის პაჩის აგებას აუდიო ფაილები არ სჭირდება. საჭიროების შემთხვევაში შეგიძლიათ FFmpeg კონვერტაციის გაშვება ზემოდან.'
                  : 'Text localization patches do not require audio clips. Imported dialogue cues appear here with waveform preview and dubbing tools.'
              }
            />
          ) : (
            <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)_320px]">
              {/* Left: Clip Browser */}
              <Panel className="flex max-h-[620px] flex-col overflow-hidden">
                <div className="space-y-2 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] p-3">
                  <div className="flex items-center justify-between text-xs font-semibold text-[var(--qg-text)]">
                    <span>{isKa ? 'აუდიო კლიპები' : 'Audio Clips'}</span>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--qg-text-muted)]">
                      {filteredClips.length}
                    </span>
                  </div>
                  <SearchInput
                    value={clipSearch}
                    onChange={(e) => setClipSearch(e.target.value)}
                    onClear={() => setClipSearch('')}
                    placeholder={isKa ? 'კლიპის ძებნა…' : 'Filter clips…'}
                  />
                  <Select
                    value={clipStatusFilter}
                    onChange={(e) => setClipStatusFilter(e.target.value as 'all' | AudioAsset['status'])}
                    className="w-full"
                  >
                    <option value="all">{isKa ? 'ყველა სტატუსი' : 'All Statuses'}</option>
                    <option value="original">Original</option>
                    <option value="script_ready">Script Ready</option>
                    <option value="recorded">Recorded</option>
                    <option value="reimport_unsupported">Re-import Unsupported</option>
                  </Select>
                </div>
                <div className="flex-1 divide-y divide-[var(--qg-border)]/70 overflow-y-auto">
                  {filteredClips.map((clip) => {
                    const selected = activeClip?.id === clip.id;
                    return (
                      <button
                        key={clip.id}
                        type="button"
                        onClick={() => setSelectedId(clip.id)}
                        className={`block w-full px-3.5 py-2.5 text-left transition-colors ${
                          selected ? 'bg-[var(--qg-accent)]/12' : 'hover:bg-[var(--qg-elevated)]/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-mono font-medium text-[var(--qg-text)]">
                            {clip.fileName}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--qg-text-muted)]">
                            {clip.durationSec}s
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2 text-[10px]">
                          <span className="truncate text-[var(--qg-text-muted)]">
                            {clip.speaker ? `${clip.speaker} · ` : ''}
                            {clip.system}
                          </span>
                          <StatusText
                            tone={
                              clip.status === 'recorded'
                                ? 'success'
                                : clip.status === 'script_ready'
                                  ? 'accent'
                                  : clip.status === 'reimport_unsupported'
                                    ? 'warning'
                                    : 'neutral'
                            }
                            className="text-[10px]"
                          >
                            {clip.status} ({clip.takesCount})
                          </StatusText>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </Panel>

              {/* Center: Waveform & Dubbing Deck */}
              {activeClip && (
                <Panel className="flex flex-col space-y-4 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--qg-border)] pb-3">
                    <div className="min-w-0">
                      <h2 className="truncate font-mono text-sm font-semibold text-[var(--qg-text)]">
                        {activeClip.fileName}
                      </h2>
                      <p className="truncate font-mono text-[11px] text-[var(--qg-text-muted)]">
                        {activeClip.internalPath}
                      </p>
                    </div>
                    <Select
                      value={activeClip.status}
                      onChange={(e) =>
                        onUpdateAudio(activeClip.id, { status: e.target.value as AudioAsset['status'] })
                      }
                    >
                      <option value="original">original</option>
                      <option value="script_ready">script_ready</option>
                      <option value="recorded">recorded</option>
                      <option value="reimport_unsupported">reimport_unsupported</option>
                    </Select>
                  </div>

                  {/* Interactive Waveform & Trim Window */}
                  <div className="space-y-3 rounded-xl border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-4">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-[var(--qg-text-secondary)]">
                        {activeTake
                          ? isKa
                            ? `ჩატვირთული ტეიკი: ${activeTake.fileName ?? 'Mic Take'}`
                            : `Active Take: ${activeTake.fileName ?? 'Mic Take'}`
                          : isKa
                            ? 'ტალღური ენველოპი (ჩაწერეთ ან ატვირთეთ .wav/.ogg ნიმუში)'
                            : 'Cue Envelope (record or load a local audio file for real waveform)'}
                      </span>
                      <span className="font-mono tabular-nums text-[var(--qg-text-muted)]">
                        {formatClock((effectiveDuration * playProgressPct) / 100)} / {formatClock(effectiveDuration)}
                      </span>
                    </div>

                    <div
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
                        setPlayProgressPct(pct);
                        if (audioElRef.current && effectiveDuration > 0) {
                          audioElRef.current.currentTime = (effectiveDuration * pct) / 100;
                        }
                      }}
                      className="relative flex h-28 cursor-pointer items-center gap-[2px] overflow-hidden rounded-lg border border-[var(--qg-border)] bg-[var(--qg-rail)] px-2"
                    >
                      {/* Trim highlight region */}
                      <div
                        className="pointer-events-none absolute inset-y-0 bg-[var(--qg-accent)]/10 border-x border-[var(--qg-accent)]/40"
                        style={{
                          left: `${trimRange.startPct}%`,
                          width: `${Math.max(0, trimRange.endPct - trimRange.startPct)}%`,
                        }}
                      />
                      {activePeaks.map((amp, i) => {
                        const barPct = ((i + 0.5) / activePeaks.length) * 100;
                        const inTrim = barPct >= trimRange.startPct && barPct <= trimRange.endPct;
                        const played = barPct <= playProgressPct;
                        return (
                          <div
                            key={i}
                            className="relative z-10 flex-1 rounded-full transition-colors"
                            style={{
                              height: `${Math.round(amp * 86)}%`,
                              backgroundColor: !inTrim
                                ? 'rgba(255,255,255,0.12)'
                                : played
                                  ? 'var(--qg-accent)'
                                  : 'rgba(168,107,208,0.45)',
                            }}
                          />
                        );
                      })}
                      {/* Playhead */}
                      <div
                        className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-[var(--qg-text)]"
                        style={{ left: `${playProgressPct}%` }}
                      />
                    </div>

                    {/* Transport & Recording Controls */}
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!activeTake}
                        leftIcon={playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                        onClick={togglePlayback}
                      >
                        {playing ? (isKa ? 'პაუზა' : 'Pause') : isKa ? 'მოსმენა' : 'Play Take'}
                      </Button>

                      <Button
                        size="sm"
                        variant={recording ? 'danger' : 'primary'}
                        leftIcon={recording ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                        onClick={() => void toggleRecording()}
                      >
                        {recording ? (isKa ? 'გაჩერება' : 'Stop Rec') : isKa ? 'მიკროფონით ჩაწერა' : 'Record Take'}
                      </Button>

                      <Button
                        size="sm"
                        variant="ghost"
                        leftIcon={<Upload className="h-3.5 w-3.5" />}
                        onClick={() => localAudioInputRef.current?.click()}
                      >
                        {isKa ? 'ლოკალური აუდიო' : 'Load Audio'}
                      </Button>
                      <input
                        ref={localAudioInputRef}
                        type="file"
                        accept="audio/*,.wav,.ogg,.mp3,.webm"
                        className="hidden"
                        onChange={(e) => void handleAttachLocalAudio(e)}
                      />

                      {activeTake && (
                        <audio
                          ref={audioElRef}
                          src={activeTake.url}
                          className="hidden"
                          onLoadedMetadata={(e) => {
                            const d = e.currentTarget.duration;
                            if (Number.isFinite(d) && d > 0) setAudioDurationSec(d);
                          }}
                          onTimeUpdate={(e) => {
                            const cur = e.currentTarget.currentTime;
                            const dur = e.currentTarget.duration || effectiveDuration;
                            if (dur > 0) {
                              setPlayProgressPct((cur / dur) * 100);
                              if (cur >= (dur * trimRange.endPct) / 100) {
                                e.currentTarget.pause();
                                setPlaying(false);
                              }
                            }
                          }}
                          onEnded={() => setPlaying(false)}
                        />
                      )}
                    </div>

                    {/* Non-destructive Trim Bounds */}
                    <div className="grid gap-3 border-t border-[var(--qg-border)] pt-3 sm:grid-cols-2">
                      <label className="space-y-1 text-[11px] text-[var(--qg-text-muted)]">
                        <div className="flex items-center justify-between font-mono tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <Scissors className="h-3 w-3 text-[var(--qg-accent-soft)]" />
                            {isKa ? 'დასაწყისი' : 'Trim In'}
                          </span>
                          <span className="text-[var(--qg-text)]">{formatClock(trimStartSec)}</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(5, trimRange.endPct - 5)}
                          value={trimRange.startPct}
                          onChange={(e) => setTrimRange((r) => ({ ...r, startPct: Number(e.target.value) }))}
                          className="w-full accent-[var(--qg-accent)]"
                        />
                      </label>

                      <label className="space-y-1 text-[11px] text-[var(--qg-text-muted)]">
                        <div className="flex items-center justify-between font-mono tabular-nums">
                          <span>{isKa ? 'დასასრული' : 'Trim Out'}</span>
                          <span className="text-[var(--qg-text)]">
                            {formatClock(trimEndSec)} ({formatClock(Math.max(0, trimEndSec - trimStartSec))})
                          </span>
                        </div>
                        <input
                          type="range"
                          min={Math.min(95, trimRange.startPct + 5)}
                          max={100}
                          value={trimRange.endPct}
                          onChange={(e) => setTrimRange((r) => ({ ...r, endPct: Number(e.target.value) }))}
                          className="w-full accent-[var(--qg-accent)]"
                        />
                      </label>
                    </div>
                  </div>

                  <p className="text-[11px] text-[var(--qg-text-muted)]">
                    {isKa
                      ? 'შენიშვნა: Wwise/FMOD აუდიო კონტეინერებში ფაილების ჩაბრუნებას სჭირდება შესაბამისი გარე SDK/კოდერი.'
                      : 'Note: Wwise/FMOD audio bank re-import requires compatible external SDK/encoder tools.'}
                  </p>
                </Panel>
              )}

              {/* Right: Speaker, Transcript & Linked Subtitle Script */}
              {activeClip && (
                <Panel className="flex flex-col space-y-4 p-4">
                  <div className="border-b border-[var(--qg-border)] pb-2.5">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                      {isKa ? 'სკრიპტი და მოსაუბრე' : 'Script & Speaker Context'}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2.5">
                      <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'მოსაუბრე' : 'Speaker'}</div>
                      <div className="mt-0.5 truncate font-medium text-[var(--qg-text)]">
                        {activeClip.speaker || '—'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-2.5">
                      <div className="text-[10px] text-[var(--qg-text-muted)]">{isKa ? 'სისტემა' : 'Audio System'}</div>
                      <div className="mt-0.5 font-mono text-[var(--qg-text)]">{activeClip.system}</div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-text-muted)]">
                      {isKa ? 'ორიგინალი რეპლიკა' : 'Original Transcript'}
                    </div>
                    <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-xs leading-relaxed text-[var(--qg-text-secondary)]">
                      {activeClip.originalTranscript || '—'}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--qg-accent-soft)]">
                      {isKa ? 'ქართული გახმოვანების სკრიპტი' : 'Georgian Dubbing Script'}
                    </div>
                    <textarea
                      rows={5}
                      value={activeClip.georgianScript}
                      onChange={(e) => onUpdateAudio(activeClip.id, { georgianScript: e.target.value })}
                      placeholder={isKa ? 'ჩაწერეთ ქართული გახმოვანების ტექსტი…' : 'Enter Georgian voiceover script…'}
                      className="w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-xs leading-relaxed text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none"
                    />
                  </div>

                  {linkedCue && (
                    <div className="rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-3 text-[11px]">
                      <div className="flex items-center justify-between text-[var(--qg-text-muted)]">
                        <span>{isKa ? 'დაკავშირებული სუბტიტრი' : 'Linked Subtitle Cue'}</span>
                        <span className="font-mono">
                          {linkedCue.startTime} → {linkedCue.endTime}
                        </span>
                      </div>
                      <p className="mt-1 text-[var(--qg-text)]">
                        {linkedCue.translatedText || linkedCue.originalText}
                      </p>
                    </div>
                  )}
                </Panel>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
