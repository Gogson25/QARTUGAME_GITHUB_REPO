using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Versions;
using UAssetAPI;
using UAssetAPI.ExportTypes;
using UAssetAPI.PropertyTypes.Objects;
using UAssetAPI.PropertyTypes.Structs;
using UAssetAPI.UnrealTypes;

namespace QartuUeHelper;

internal sealed record ExtractedEntryDto(
    string Id,
    string Namespace,
    string Key,
    string SourceText,
    string AssetClass,
    string FilePath
);

internal sealed record TranslationUpdateDto(
    [property: JsonPropertyName("key")] string? Key,
    [property: JsonPropertyName("namespace")] string? Namespace,
    [property: JsonPropertyName("sourceText")] string? SourceText,
    [property: JsonPropertyName("translatedText")] string? TranslatedText
);

internal static class Program
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        WriteIndented = true,
    };

    private static readonly EngineVersion[] CandidateUAssetVersions =
    {
        EngineVersion.VER_UE5_4,
        EngineVersion.VER_UE5_3,
        EngineVersion.VER_UE5_2,
        EngineVersion.VER_UE5_1,
        EngineVersion.VER_UE5_0,
        EngineVersion.VER_UE4_27,
        EngineVersion.VER_UE4_26,
        EngineVersion.VER_UE4_25,
        EngineVersion.VER_UE4_22,
    };

    private static readonly EGame[] CandidateCueVersions =
    {
        EGame.GAME_UE5_4,
        EGame.GAME_UE5_3,
        EGame.GAME_UE5_1,
        EGame.GAME_UE4_27,
    };

    public static int Main(string[] args)
    {
        try
        {
            if (args.Length == 0 || args[0] is "--version" or "-v" or "--help" or "-h")
            {
                Console.WriteLine("QartuUeHelper 1.0.0 (CUE4Parse Apache-2.0 + UAssetAPI MIT)");
                return 0;
            }

            string command = args[0].ToLowerInvariant();
            return command switch
            {
                "inspect-dir" => RunInspectDir(args.Skip(1).ToArray()),
                "extract-strings" => RunExtractStrings(args.Skip(1).ToArray()),
                "import-strings" => RunImportStrings(args.Skip(1).ToArray()),
                "extract-pak-loc" => RunExtractPakLoc(args.Skip(1).ToArray()),
                "extract-font" => RunExtractFont(args.Skip(1).ToArray()),
                "inspect-fonts" => RunInspectFonts(args.Skip(1).ToArray()),
                _ => WriteError($"Unknown command: {command}"),
            };
        }
        catch (Exception ex)
        {
            return WriteError(ex.Message);
        }
    }

    private static int WriteJson(object payload, int exitCode = 0)
    {
        Console.WriteLine(JsonSerializer.Serialize(payload, JsonOpts));
        return exitCode;
    }

    private static int WriteError(string message)
    {
        return WriteJson(new { ok = false, error = message }, 1);
    }

    private static (UAsset? Asset, EngineVersion? Version, string? Error) TryLoadUAsset(string uassetPath)
    {
        string? lastError = null;
        foreach (var ver in CandidateUAssetVersions)
        {
            try
            {
                var asset = new UAsset(uassetPath, ver);
                if (asset.Exports.Count > 0)
                {
                    return (asset, ver, null);
                }
            }
            catch (Exception ex)
            {
                lastError = ex.Message;
            }
        }
        return (null, null, lastError ?? "Unable to parse cooked .uasset with supported UE4/UE5 versions.");
    }

    private static int RunInspectDir(string[] args)
    {
        if (args.Length < 1) return WriteError("Usage: inspect-dir <directory>");
        string targetDir = Path.GetFullPath(args[0]);
        if (!Directory.Exists(targetDir)) return WriteError($"Directory not found: {targetDir}");

        var uassets = Directory.GetFiles(targetDir, "*.uasset", SearchOption.AllDirectories);
        var ufonts = Directory.GetFiles(targetDir, "*.ufont", SearchOption.AllDirectories);
        var locres = Directory.GetFiles(targetDir, "*.locres", SearchOption.AllDirectories);
        int stringTables = 0;
        int dataTables = 0;
        string? detectedVersion = null;

        foreach (string path in uassets.Take(80))
        {
            var (asset, ver, _) = TryLoadUAsset(path);
            if (asset is null) continue;
            detectedVersion ??= ver?.ToString();
            foreach (var export in asset.Exports)
            {
                if (export is StringTableExport) stringTables++;
                else if (export is DataTableExport) dataTables++;
            }
        }

        return WriteJson(new
        {
            ok = true,
            directory = targetDir,
            uassetCount = uassets.Length,
            ufontCount = ufonts.Length,
            locresCount = locres.Length,
            stringTables,
            dataTables,
            detectedVersion,
        });
    }

    private static void CollectProperties(
        PropertyData prop,
        string ns,
        string pathPrefix,
        string assetClass,
        string relPath,
        List<ExtractedEntryDto> results,
        HashSet<string> dedupe
    )
    {
        string propName = prop.Name?.ToString() ?? "Prop";
        string nextKey = string.IsNullOrEmpty(pathPrefix) ? propName : $"{pathPrefix}.{propName}";

        if (prop is TextPropertyData textProp)
        {
            string? val = textProp.CultureInvariantString?.Value ?? textProp.Value?.Value;
            AddIfValid(ns, nextKey, val, assetClass, relPath, results, dedupe);
            return;
        }

        if (prop is StrPropertyData strProp)
        {
            string? val = strProp.Value?.Value;
            if (!string.IsNullOrWhiteSpace(val) && LooksLikeReadableSentence(val))
            {
                AddIfValid(ns, nextKey, val, assetClass, relPath, results, dedupe);
            }
            return;
        }

        if (prop is StructPropertyData structProp && structProp.Value != null)
        {
            foreach (var child in structProp.Value)
            {
                CollectProperties(child, ns, nextKey, assetClass, relPath, results, dedupe);
            }
            return;
        }

        if (prop is ArrayPropertyData arrProp && arrProp.Value != null)
        {
            for (int i = 0; i < arrProp.Value.Length; i++)
            {
                CollectProperties(arrProp.Value[i], ns, $"{nextKey}[{i}]", assetClass, relPath, results, dedupe);
            }
        }
    }

    private static bool LooksLikeReadableSentence(string text)
    {
        if (text.Length < 2 || text.Length > 2000) return false;
        if (text.StartsWith("/Game/", StringComparison.OrdinalIgnoreCase)) return false;
        if (text.StartsWith("/Script/", StringComparison.OrdinalIgnoreCase)) return false;
        if (text.StartsWith("/Engine/", StringComparison.OrdinalIgnoreCase)) return false;
        int letters = text.Count(char.IsLetter);
        return letters >= 2;
    }

    private static void AddIfValid(
        string ns,
        string key,
        string? sourceText,
        string assetClass,
        string filePath,
        List<ExtractedEntryDto> results,
        HashSet<string> dedupe
    )
    {
        if (string.IsNullOrWhiteSpace(sourceText)) return;
        string clean = sourceText.Trim();
        if (clean.Length == 0) return;
        string token = $"{filePath}::{ns}::{key}::{clean}";
        if (!dedupe.Add(token)) return;
        results.Add(new ExtractedEntryDto(
            Id: $"ue_{results.Count + 1}",
            Namespace: string.IsNullOrWhiteSpace(ns) ? "Default" : ns,
            Key: string.IsNullOrWhiteSpace(key) ? $"KEY_{results.Count + 1}" : key,
            SourceText: clean,
            AssetClass: assetClass,
            FilePath: filePath
        ));
    }

    private static int RunExtractStrings(string[] args)
    {
        if (args.Length < 2) return WriteError("Usage: extract-strings <inputPathOrDir> <outputJsonPath> [--include-normal-exports]");
        string input = Path.GetFullPath(args[0]);
        string outputJson = Path.GetFullPath(args[1]);
        bool includeNormalExports = args.Any(a => string.Equals(a, "--include-normal-exports", StringComparison.OrdinalIgnoreCase));
        if (!File.Exists(input) && !Directory.Exists(input))
        {
            return WriteError($"Input path does not exist: {input}");
        }

        string rootDir = File.Exists(input) ? Path.GetDirectoryName(input) ?? "." : input;
        string[] files = File.Exists(input)
            ? new[] { input }
            : Directory.GetFiles(input, "*.uasset", SearchOption.AllDirectories);

        var entries = new List<ExtractedEntryDto>();
        var warnings = new List<string>();
        var dedupe = new HashSet<string>(StringComparer.Ordinal);
        int parsedAssets = 0;

        foreach (string file in files)
        {
            string relPath = Path.GetRelativePath(rootDir, file).Replace('\\', '/');
            var (asset, _, err) = TryLoadUAsset(file);
            if (asset is null)
            {
                warnings.Add($"{relPath}: {err}");
                continue;
            }

            parsedAssets++;
            string fileNs = Path.GetFileNameWithoutExtension(file);
            foreach (var export in asset.Exports)
            {
                if (export is StringTableExport st && st.Table != null)
                {
                    string tableNs = st.Table.TableNamespace?.Value ?? fileNs;
                    foreach (var kv in st.Table)
                    {
                        string k = kv.Key?.Value ?? kv.Key?.ToString() ?? string.Empty;
                        string v = kv.Value?.Value ?? kv.Value?.ToString() ?? string.Empty;
                        AddIfValid(tableNs, k, v, "StringTable", relPath, entries, dedupe);
                    }
                }
                else if (export is DataTableExport dt && dt.Table?.Data != null)
                {
                    foreach (var row in dt.Table.Data)
                    {
                        string rowKey = row.Name?.ToString() ?? "Row";
                        if (row.Value is null) continue;
                        foreach (var col in row.Value)
                        {
                            CollectProperties(col, fileNs, rowKey, "DataTable", relPath, entries, dedupe);
                        }
                    }
                }
                else if (includeNormalExports && export is NormalExport norm && norm.Data != null)
                {
                    string exportPrefix = norm.ObjectName?.ToString() ?? string.Empty;
                    foreach (var prop in norm.Data)
                    {
                        CollectProperties(prop, fileNs, exportPrefix, "NormalExport", relPath, entries, dedupe);
                    }
                }
            }
        }

        string? outDir = Path.GetDirectoryName(outputJson);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);
        File.WriteAllText(outputJson, JsonSerializer.Serialize(new
        {
            ok = true,
            parsedAssets,
            entryCount = entries.Count,
            entries,
            warnings,
        }, JsonOpts));

        return WriteJson(new
        {
            ok = true,
            parsedAssets,
            entryCount = entries.Count,
            outputJson,
            warningCount = warnings.Count,
        });
    }

    private static int UpdateProperties(
        PropertyData prop,
        string pathPrefix,
        Dictionary<string, string> byKey,
        Dictionary<string, string> bySource
    )
    {
        int updated = 0;
        string propName = prop.Name?.ToString() ?? "Prop";
        string nextKey = string.IsNullOrEmpty(pathPrefix) ? propName : $"{pathPrefix}.{propName}";

        if (prop is TextPropertyData textProp)
        {
            string? src = textProp.CultureInvariantString?.Value ?? textProp.Value?.Value;
            if (TryResolveReplacement(nextKey, src, byKey, bySource, out string? replacement) && replacement is not null)
            {
                if (textProp.CultureInvariantString != null)
                {
                    textProp.CultureInvariantString = FString.FromString(replacement);
                    updated++;
                }
                else if (textProp.Value != null)
                {
                    textProp.Value = FString.FromString(replacement);
                    updated++;
                }
            }
            return updated;
        }

        if (prop is StrPropertyData strProp)
        {
            string? src = strProp.Value?.Value;
            if (TryResolveReplacement(nextKey, src, byKey, bySource, out string? replacement) && replacement is not null)
            {
                strProp.Value = FString.FromString(replacement);
                updated++;
            }
            return updated;
        }

        if (prop is StructPropertyData structProp && structProp.Value != null)
        {
            foreach (var child in structProp.Value)
            {
                updated += UpdateProperties(child, nextKey, byKey, bySource);
            }
            return updated;
        }

        if (prop is ArrayPropertyData arrProp && arrProp.Value != null)
        {
            for (int i = 0; i < arrProp.Value.Length; i++)
            {
                updated += UpdateProperties(arrProp.Value[i], $"{nextKey}[{i}]", byKey, bySource);
            }
        }

        return updated;
    }

    private static bool TryResolveReplacement(
        string key,
        string? source,
        Dictionary<string, string> byKey,
        Dictionary<string, string> bySource,
        out string? replacement
    )
    {
        if (!string.IsNullOrWhiteSpace(key) && byKey.TryGetValue(key, out replacement) && !string.IsNullOrWhiteSpace(replacement))
        {
            return true;
        }
        if (!string.IsNullOrWhiteSpace(source) && bySource.TryGetValue(source.Trim(), out replacement) && !string.IsNullOrWhiteSpace(replacement))
        {
            return true;
        }
        replacement = null;
        return false;
    }

    private static int RunImportStrings(string[] args)
    {
        if (args.Length < 3) return WriteError("Usage: import-strings <uassetPath> <translationsJsonPath> <outputUassetPath>");
        string uassetPath = Path.GetFullPath(args[0]);
        string translationsPath = Path.GetFullPath(args[1]);
        string outputPath = Path.GetFullPath(args[2]);

        if (!File.Exists(uassetPath)) return WriteError($"Source .uasset not found: {uassetPath}");
        if (!File.Exists(translationsPath)) return WriteError($"Translations JSON not found: {translationsPath}");
        if (string.Equals(uassetPath, outputPath, StringComparison.OrdinalIgnoreCase))
        {
            return WriteError("Output path must differ from original .uasset path to keep original files untouched.");
        }

        var updates = JsonSerializer.Deserialize<List<TranslationUpdateDto>>(File.ReadAllText(translationsPath), JsonOpts) ?? new();
        var byKey = new Dictionary<string, string>(StringComparer.Ordinal);
        var bySource = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var item in updates)
        {
            if (string.IsNullOrWhiteSpace(item.TranslatedText)) continue;
            if (!string.IsNullOrWhiteSpace(item.Key)) byKey[item.Key.Trim()] = item.TranslatedText;
            if (!string.IsNullOrWhiteSpace(item.SourceText)) bySource[item.SourceText.Trim()] = item.TranslatedText;
        }

        var (asset, _, err) = TryLoadUAsset(uassetPath);
        if (asset is null) return WriteError(err ?? "Unable to load .uasset");

        int updatedCount = 0;
        foreach (var export in asset.Exports)
        {
            if (export is StringTableExport st && st.Table != null)
            {
                var keys = st.Table.Keys.ToList();
                foreach (var k in keys)
                {
                    string keyStr = k?.Value ?? k?.ToString() ?? string.Empty;
                    string srcStr = st.Table[k!]?.Value ?? st.Table[k!]?.ToString() ?? string.Empty;
                    if (TryResolveReplacement(keyStr, srcStr, byKey, bySource, out string? replacement) && replacement is not null)
                    {
                        st.Table[k!] = FString.FromString(replacement);
                        updatedCount++;
                    }
                }
            }
            else if (export is DataTableExport dt && dt.Table?.Data != null)
            {
                foreach (var row in dt.Table.Data)
                {
                    string rowKey = row.Name?.ToString() ?? "Row";
                    if (row.Value is null) continue;
                    foreach (var col in row.Value)
                    {
                        updatedCount += UpdateProperties(col, rowKey, byKey, bySource);
                    }
                }
            }
            else if (export is NormalExport norm && norm.Data != null)
            {
                string exportPrefix = norm.ObjectName?.ToString() ?? string.Empty;
                foreach (var prop in norm.Data)
                {
                    updatedCount += UpdateProperties(prop, exportPrefix, byKey, bySource);
                }
            }
        }

        string? outDir = Path.GetDirectoryName(outputPath);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);
        asset.Write(outputPath);

        return WriteJson(new
        {
            ok = true,
            updatedCount,
            outputPath,
        });
    }

    private static bool IsLocalizationRelevantVirtualPath(string virtualPath)
    {
        string p = virtualPath.Replace('\\', '/').ToLowerInvariant();
        if (p.EndsWith(".locres") || p.EndsWith(".locmeta") || p.EndsWith(".po") || p.EndsWith(".pot")) return true;
        if (p.EndsWith(".ttf") || p.EndsWith(".otf") || p.EndsWith(".ufont")) return true;
        if (p.EndsWith(".srt") || p.EndsWith(".vtt")) return true;
        if (p.EndsWith(".csv") || p.EndsWith(".json") || p.EndsWith(".xml") || p.EndsWith(".ini"))
        {
            return p.Contains("/localization/") || p.Contains("/dialogue/") || p.Contains("/subtitles/");
        }
        if (p.EndsWith(".uasset") || p.EndsWith(".uexp") || p.EndsWith(".ubulk") || p.EndsWith(".uptnl"))
        {
            return p.Contains("/localization/")
                || p.Contains("/fonts/")
                || p.Contains("/font/")
                || p.Contains("stringtable")
                || p.Contains("st_")
                || p.Contains("fontface");
        }
        return false;
    }

    private static int RunExtractPakLoc(string[] args)
    {
        if (args.Length < 2) return WriteError("Usage: extract-pak-loc <paksOrGameDir> <outputDir> [--aes <hex>]");
        string sourceDir = Path.GetFullPath(args[0]);
        string outputDir = Path.GetFullPath(args[1]);
        string? aesHex = null;
        for (int i = 2; i < args.Length - 1; i++)
        {
            if (args[i] == "--aes") aesHex = args[i + 1];
        }
        if (!Directory.Exists(sourceDir)) return WriteError($"Source directory not found: {sourceDir}");
        Directory.CreateDirectory(outputDir);

        DefaultFileProvider? provider = null;
        foreach (var eGame in CandidateCueVersions)
        {
            try
            {
                var p = new DefaultFileProvider(sourceDir, SearchOption.AllDirectories, new VersionContainer(eGame), StringComparer.OrdinalIgnoreCase);
                p.Initialize();
                if (!string.IsNullOrWhiteSpace(aesHex))
                {
                    p.SubmitKey(new FGuid(), new FAesKey(aesHex.Trim()));
                }
                if (p.Files.Count > 0)
                {
                    provider = p;
                    break;
                }
                p.Dispose();
            }
            catch
            {
                // try next UE version profile
            }
        }

        if (provider is null)
        {
            return WriteError("No readable Unreal Engine packages could be mounted with CUE4Parse.");
        }

        using (provider)
        {
            var extractedFiles = new List<string>();
            string normalizedRoot = Path.GetFullPath(outputDir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;

            foreach (var kv in provider.Files)
            {
                if (!IsLocalizationRelevantVirtualPath(kv.Key)) continue;
                string rel = kv.Key.TrimStart('/', '\\').Replace('/', Path.DirectorySeparatorChar);
                string target = Path.GetFullPath(Path.Combine(outputDir, rel));
                if (!target.StartsWith(normalizedRoot, StringComparison.OrdinalIgnoreCase)) continue;

                byte[]? bytes = kv.Value.SafeRead();
                if (bytes is null || bytes.Length == 0) continue;

                string? parent = Path.GetDirectoryName(target);
                if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                File.WriteAllBytes(target, bytes);
                extractedFiles.Add(rel.Replace('\\', '/'));
            }

            return WriteJson(new
            {
                ok = true,
                mountedFiles = provider.Files.Count,
                extractedCount = extractedFiles.Count,
                outputDir,
                extractedFiles = extractedFiles.Take(200),
            });
        }
    }

    private static int RunExtractFont(string[] args)
    {
        if (args.Length < 2) return WriteError("Usage: extract-font <ufontOrUassetPath> <outputFontPath>");
        string inputPath = Path.GetFullPath(args[0]);
        string outputPath = Path.GetFullPath(args[1]);
        if (!File.Exists(inputPath)) return WriteError($"Font file not found: {inputPath}");

        byte[] raw = File.ReadAllBytes(inputPath);
        int sfntOffset = FindSfntHeaderOffset(raw);
        if (sfntOffset < 0)
        {
            return WriteError("No embedded TrueType/OpenType (SFNT) font header detected inside this container.");
        }

        int numTables = (raw[sfntOffset + 4] << 8) | raw[sfntOffset + 5];
        if (numTables <= 0 || numTables > 128 || sfntOffset + 12 + numTables * 16 > raw.Length)
        {
            return WriteError("Detected SFNT header is incomplete or truncated.");
        }

        int maxEnd = sfntOffset + 12 + numTables * 16;
        for (int i = 0; i < numTables; i++)
        {
            int rec = sfntOffset + 12 + i * 16;
            uint offset = (uint)((raw[rec + 8] << 24) | (raw[rec + 9] << 16) | (raw[rec + 10] << 8) | raw[rec + 11]);
            uint len = (uint)((raw[rec + 12] << 24) | (raw[rec + 13] << 16) | (raw[rec + 14] << 8) | raw[rec + 15]);
            long tableEnd = sfntOffset + (long)offset + (long)len;
            if (tableEnd > maxEnd && tableEnd <= raw.Length)
            {
                maxEnd = (int)tableEnd;
            }
        }

        int fontLen = Math.Max(0, maxEnd - sfntOffset);
        if (fontLen < 128)
        {
            return WriteError("Extracted SFNT payload is too small to be a valid font.");
        }

        string? outDir = Path.GetDirectoryName(outputPath);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);
        using (var fs = File.Create(outputPath))
        {
            fs.Write(raw, sfntOffset, fontLen);
        }

        return WriteJson(new
        {
            ok = true,
            outputPath,
            sizeBytes = fontLen,
        });
    }

    private static readonly string[] FontExportClassHints =
    {
        "Font",
        "FontFace",
        "CompositeFont",
        "Typeface",
        "SlateFontInfo",
        "FontBulkData",
    };

    private static bool IsFontClassName(string className)
    {
        if (string.IsNullOrWhiteSpace(className)) return false;
        foreach (string hint in FontExportClassHints)
        {
            if (string.Equals(className, hint, StringComparison.OrdinalIgnoreCase)
                || className.Contains(hint, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }
        return false;
    }

    private static bool HasValidSfntPayload(byte[] buf)
    {
        int offset = FindSfntHeaderOffset(buf);
        if (offset < 0) return false;
        int numTables = (buf[offset + 4] << 8) | buf[offset + 5];
        if (numTables <= 0 || numTables > 128 || offset + 12 + numTables * 16 > buf.Length) return false;
        int maxEnd = offset + 12 + numTables * 16;
        for (int i = 0; i < numTables; i++)
        {
            int rec = offset + 12 + i * 16;
            uint tblOff = (uint)((buf[rec + 8] << 24) | (buf[rec + 9] << 16) | (buf[rec + 10] << 8) | buf[rec + 11]);
            uint tblLen = (uint)((buf[rec + 12] << 24) | (buf[rec + 13] << 16) | (buf[rec + 14] << 8) | buf[rec + 15]);
            long end = offset + (long)tblOff + (long)tblLen;
            if (end > maxEnd && end <= buf.Length) maxEnd = (int)end;
        }
        return (maxEnd - offset) >= 128;
    }

    private static List<string> FindCompanionFiles(string basePathNoExt)
    {
        string[] exts = { ".uasset", ".uexp", ".ubulk", ".uptnl", ".ufont", ".ttf", ".otf" };
        var companions = new List<string>();
        foreach (string ext in exts)
        {
            string candidate = basePathNoExt + ext;
            if (File.Exists(candidate)) companions.Add(candidate);
        }
        return companions;
    }

    private static int RunInspectFonts(string[] args)
    {
        if (args.Length < 1) return WriteError("Usage: inspect-fonts <directory>");
        string targetDir = Path.GetFullPath(args[0]);
        if (!Directory.Exists(targetDir)) return WriteError($"Directory not found: {targetDir}");

        var results = new List<object>();
        var uassets = Directory.GetFiles(targetDir, "*.uasset", SearchOption.AllDirectories);
        var ufonts = Directory.GetFiles(targetDir, "*.ufont", SearchOption.AllDirectories);
        var rawFonts = Directory.GetFiles(targetDir, "*.*", SearchOption.AllDirectories)
            .Where(p => p.EndsWith(".ttf", StringComparison.OrdinalIgnoreCase) || p.EndsWith(".otf", StringComparison.OrdinalIgnoreCase))
            .ToArray();

        foreach (string path in uassets)
        {
            var (asset, ver, _) = TryLoadUAsset(path);
            if (asset is null) continue;

            var matchedClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            bool hasFontAtlasTexture = false;
            var importDeps = new List<string>();

            foreach (var export in asset.Exports)
            {
                string cls = export.GetExportClassType()?.ToString() ?? string.Empty;
                if (IsFontClassName(cls))
                {
                    matchedClasses.Add(cls);
                }
                else if (string.Equals(cls, "Texture2D", StringComparison.OrdinalIgnoreCase)
                    && (export.ObjectName?.ToString()?.Contains("font", StringComparison.OrdinalIgnoreCase) == true
                        || export.ObjectName?.ToString()?.Contains("atlas", StringComparison.OrdinalIgnoreCase) == true))
                {
                    hasFontAtlasTexture = true;
                }
            }

            if (matchedClasses.Count == 0 && !hasFontAtlasTexture) continue;

            foreach (var imp in asset.Imports)
            {
                string cls = imp.ClassName?.ToString() ?? string.Empty;
                string obj = imp.ObjectName?.ToString() ?? string.Empty;
                if (IsFontClassName(cls) || obj.Contains("font", StringComparison.OrdinalIgnoreCase))
                {
                    importDeps.Add($"{cls}:{obj}");
                }
            }

            string noExt = Path.Combine(Path.GetDirectoryName(path) ?? targetDir, Path.GetFileNameWithoutExtension(path));
            var companions = FindCompanionFiles(noExt);
            bool extractedValidSfnt = false;
            long sizeBytes = new FileInfo(path).Length;

            foreach (string comp in companions)
            {
                if (comp.EndsWith(".ufont", StringComparison.OrdinalIgnoreCase)
                    || comp.EndsWith(".ttf", StringComparison.OrdinalIgnoreCase)
                    || comp.EndsWith(".otf", StringComparison.OrdinalIgnoreCase))
                {
                    byte[] bytes = File.ReadAllBytes(comp);
                    if (HasValidSfntPayload(bytes))
                    {
                        extractedValidSfnt = true;
                        break;
                    }
                }
            }

            results.Add(new
            {
                path = Path.GetRelativePath(targetDir, path).Replace('\\', '/'),
                kind = matchedClasses.Count > 0 ? "ue_font_asset" : "font_atlas_texture",
                ueVersion = ver?.ToString(),
                exportClasses = matchedClasses.OrderBy(c => c).ToArray(),
                hasFontAtlasTexture,
                companions = companions.Select(c => Path.GetRelativePath(targetDir, c).Replace('\\', '/')).ToArray(),
                dependencies = importDeps.Distinct().Take(30).ToArray(),
                sizeBytes,
                extracted = extractedValidSfnt,
            });
        }

        foreach (string uf in ufonts)
        {
            byte[] bytes = File.ReadAllBytes(uf);
            bool validSfnt = HasValidSfntPayload(bytes);
            string noExt = Path.Combine(Path.GetDirectoryName(uf) ?? targetDir, Path.GetFileNameWithoutExtension(uf));
            results.Add(new
            {
                path = Path.GetRelativePath(targetDir, uf).Replace('\\', '/'),
                kind = "ufont_container",
                ueVersion = (string?)null,
                exportClasses = new[] { "FontFace" },
                hasFontAtlasTexture = false,
                companions = FindCompanionFiles(noExt).Select(c => Path.GetRelativePath(targetDir, c).Replace('\\', '/')).ToArray(),
                dependencies = Array.Empty<string>(),
                sizeBytes = bytes.LongLength,
                extracted = validSfnt,
            });
        }

        foreach (string rf in rawFonts)
        {
            byte[] bytes = File.ReadAllBytes(rf);
            bool validSfnt = HasValidSfntPayload(bytes);
            results.Add(new
            {
                path = Path.GetRelativePath(targetDir, rf).Replace('\\', '/'),
                kind = "sfnt_font",
                ueVersion = (string?)null,
                exportClasses = Array.Empty<string>(),
                hasFontAtlasTexture = false,
                companions = new[] { Path.GetRelativePath(targetDir, rf).Replace('\\', '/') },
                dependencies = Array.Empty<string>(),
                sizeBytes = bytes.LongLength,
                extracted = validSfnt,
            });
        }

        return WriteJson(new
        {
            ok = true,
            directory = targetDir,
            fontAssetCount = results.Count,
            fonts = results,
        });
    }

    private static int FindSfntHeaderOffset(byte[] buf)
    {
        for (int i = 0; i <= buf.Length - 16; i++)
        {
            bool isTtf = buf[i] == 0x00 && buf[i + 1] == 0x01 && buf[i + 2] == 0x00 && buf[i + 3] == 0x00;
            bool isOtf = buf[i] == (byte)'O' && buf[i + 1] == (byte)'T' && buf[i + 2] == (byte)'T' && buf[i + 3] == (byte)'O';
            if (!isTtf && !isOtf) continue;
            int numTables = (buf[i + 4] << 8) | buf[i + 5];
            if (numTables >= 4 && numTables <= 64 && i + 12 + numTables * 16 <= buf.Length)
            {
                return i;
            }
        }
        return -1;
    }
}
