using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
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
    string FilePath,
    string? SourceKind = null,
    string? HistoryType = null,
    string? ExportClass = null,
    string? ObjectPath = null,
    string? OwningPackage = null,
    string? NamespaceRaw = null,
    bool? CultureInvariant = null,
    string? TableId = null,
    string? UeVersion = null
);

internal sealed record TranslationUpdateDto(
    [property: JsonPropertyName("key")] string? Key,
    [property: JsonPropertyName("namespace")] string? Namespace,
    [property: JsonPropertyName("sourceText")] string? SourceText,
    [property: JsonPropertyName("translatedText")] string? TranslatedText,
    [property: JsonPropertyName("id")] string? Id = null,
    [property: JsonPropertyName("sourceKind")] string? SourceKind = null,
    [property: JsonPropertyName("historyType")] string? HistoryType = null
);

internal sealed class ImportUpdateCandidate
{
    public string Id { get; init; } = string.Empty;
    public string Namespace { get; init; } = "Default";
    public string Key { get; init; } = string.Empty;
    public string StrippedKey { get; init; } = string.Empty;
    public string SourceText { get; init; } = string.Empty;
    public string NormalizedSource { get; init; } = string.Empty;
    public string TranslatedText { get; init; } = string.Empty;
    public bool Matched { get; set; }
}

internal sealed record DiscoveredFontDto(
    string Path,
    string AssetName,
    string Kind,
    string UnrealClass,
    string StorageKind,
    string AssetCategory,
    string? UeVersion,
    string[] ExportClasses,
    bool HasFontAtlasTexture,
    bool IsOfflineAtlas,
    string[] Companions,
    string[] Dependencies,
    string[] ReferencedByAssets,
    string[] CompositeSubFaces,
    long SizeBytes,
    bool Extracted,
    string? ExtractedPreviewPath,
    string? SourceHash,
    string? Warning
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
        EngineVersion.VER_UE4_24,
        EngineVersion.VER_UE4_23,
        EngineVersion.VER_UE4_22,
        EngineVersion.VER_UE4_21,
        EngineVersion.VER_UE4_20,
        EngineVersion.VER_UE4_19,
        EngineVersion.VER_UE4_18,
        EngineVersion.VER_UE4_17,
        EngineVersion.VER_UE4_16,
        EngineVersion.VER_UE4_15,
        EngineVersion.VER_UE4_14,
    };

    private static readonly EGame[] CandidateCueVersions =
    {
        EGame.GAME_UE5_4,
        EGame.GAME_UE5_3,
        EGame.GAME_UE5_2,
        EGame.GAME_UE5_1,
        EGame.GAME_UE5_0,
        EGame.GAME_UE4_27,
        EGame.GAME_UE4_26,
        EGame.GAME_UE4_25,
        EGame.GAME_UE4_24,
        EGame.GAME_UE4_23,
        EGame.GAME_UE4_22,
        EGame.GAME_UE4_21,
        EGame.GAME_UE4_20,
        EGame.GAME_UE4_19,
        EGame.GAME_UE4_18,
        EGame.GAME_UE4_17,
        EGame.GAME_UE4_16,
        EGame.GAME_UE4_15,
        EGame.GAME_UE4_14,
    };

    private static FString MakeUeString(string value)
    {
        bool needsUnicode = value.Any(c => c > 0x7F);
        return needsUnicode ? FString.FromString(value, Encoding.Unicode) : FString.FromString(value);
    }

    public static int Main(string[] args)
    {
        try
        {
            if (args.Length == 0 || args[0] is "--version" or "-v" or "--help" or "-h")
            {
                Console.WriteLine("QartuUeHelper 1.3.0 (CUE4Parse Apache-2.0 + UAssetAPI MIT)");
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
                "scan-archive-fonts" => RunScanArchiveFonts(args.Skip(1).ToArray()),
                "extract-archive-font-assets" => RunExtractArchiveFontAssets(args.Skip(1).ToArray()),
                "extract-archive-assets" => RunExtractArchiveFontAssets(args.Skip(1).ToArray()),
                "rebuild-font" => RunRebuildFont(args.Skip(1).ToArray()),
                "rebuild-composite-font" => RunRebuildCompositeFont(args.Skip(1).ToArray()),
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

    private static EngineVersion? LastSucceededUAssetVersion;
    private static EGame? LastSucceededCueVersion;

    private static bool? IsLikelyUe5PackageHeader(string uassetPath)
    {
        try
        {
            using var fs = new FileStream(uassetPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            if (fs.Length < 16) return null;
            Span<byte> hdr = stackalloc byte[16];
            if (fs.Read(hdr) < 16) return null;
            uint tag = BitConverter.ToUInt32(hdr[..4]);
            if (tag != 0x9E2A83C1u) return null;
            int legacyVer = BitConverter.ToInt32(hdr[4..8]);
            // UE5 packages use LegacyFileVersion <= -8; UE4 packages use >= -7.
            if (legacyVer <= -8) return true;
            if (legacyVer >= -7 && legacyVer < 0) return false;
            return null;
        }
        catch
        {
            return null;
        }
    }

    private static (UAsset? Asset, EngineVersion? Version, string? Error) TryLoadUAsset(string uassetPath)
    {
        string? lastError = null;
        bool? likelyUe5 = IsLikelyUe5PackageHeader(uassetPath);
        IEnumerable<EngineVersion> candidates = CandidateUAssetVersions;

        if (likelyUe5 == true)
        {
            candidates = CandidateUAssetVersions.Where(v => v >= EngineVersion.VER_UE5_0);
        }
        else if (likelyUe5 == false)
        {
            candidates = CandidateUAssetVersions.Where(v => v < EngineVersion.VER_UE5_0);
        }

        // Once the project UE version is locked, try that version first + a small bounded neighbor window
        // so corrupt/unsupported assets never stall for 19x full retries.
        var orderedList = new List<EngineVersion>();
        if (LastSucceededUAssetVersion.HasValue)
        {
            orderedList.Add(LastSucceededUAssetVersion.Value);
            foreach (var v in candidates)
            {
                if (v != LastSucceededUAssetVersion.Value) orderedList.Add(v);
            }
            // Limit retries to at most 4 candidates once the project's UE version has been verified
            if (orderedList.Count > 4)
            {
                orderedList = orderedList.Take(4).ToList();
            }
        }
        else
        {
            orderedList.AddRange(candidates);
        }

        foreach (var ver in orderedList)
        {
            try
            {
                var asset = new UAsset(uassetPath, ver);
                if (asset.Exports.Count > 0)
                {
                    LastSucceededUAssetVersion = ver;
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

    private static string ComputeSha256Hex(byte[] data)
    {
        byte[] hash = SHA256.HashData(data);
        return Convert.ToHexString(hash).ToLowerInvariant();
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

    private static object? TryReadMemberObject(object target, string memberName)
    {
        var flags = System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.IgnoreCase;
        var type = target.GetType();
        var prop = type.GetProperty(memberName, flags);
        if (prop != null && prop.GetIndexParameters().Length == 0)
        {
            return prop.GetValue(target);
        }
        var field = type.GetField(memberName, flags);
        if (field != null)
        {
            return field.GetValue(target);
        }
        return null;
    }

    private static string? TryReadMemberString(object target, string memberName)
    {
        object? val = TryReadMemberObject(target, memberName);
        if (val is null) return null;
        if (val is string s) return s;
        if (val is FString fs) return fs.Value;
        return val.ToString();
    }

    private static string? TryExtractKismetStringExpr(object? expr)
    {
        if (expr is null) return null;
        if (expr is string s) return s;
        if (expr is FString fs) return fs.Value;
        string typeName = expr.GetType().Name;
        if (typeName.Contains("StringConst", StringComparison.OrdinalIgnoreCase))
        {
            object? raw = TryReadMemberObject(expr, "Value");
            if (raw is string sv) return sv;
            if (raw is FString fsv) return fsv.Value;
            return raw?.ToString();
        }
        // Handle EX_NoObject / EX_Nothing / unexpected expressions gracefully
        return null;
    }

    private static bool TrySetMemberStringOrFString(object target, string memberName, string value)
    {
        var flags = System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.IgnoreCase;
        var type = target.GetType();
        var prop = type.GetProperty(memberName, flags);
        if (prop != null && prop.CanWrite && prop.GetIndexParameters().Length == 0)
        {
            if (prop.PropertyType == typeof(string))
            {
                prop.SetValue(target, value);
                return true;
            }
            if (prop.PropertyType == typeof(FString))
            {
                prop.SetValue(target, MakeUeString(value));
                return true;
            }
        }
        var field = type.GetField(memberName, flags);
        if (field != null && !field.IsInitOnly)
        {
            if (field.FieldType == typeof(string))
            {
                field.SetValue(target, value);
                return true;
            }
            if (field.FieldType == typeof(FString))
            {
                field.SetValue(target, MakeUeString(value));
                return true;
            }
        }
        return false;
    }

    private static bool TrySetMemberObject(object target, string memberName, object value)
    {
        var flags = System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.IgnoreCase;
        var type = target.GetType();
        var prop = type.GetProperty(memberName, flags);
        if (prop != null && prop.CanWrite && prop.GetIndexParameters().Length == 0 && prop.PropertyType.IsInstanceOfType(value))
        {
            prop.SetValue(target, value);
            return true;
        }
        var field = type.GetField(memberName, flags);
        if (field != null && !field.IsInitOnly && field.FieldType.IsInstanceOfType(value))
        {
            field.SetValue(target, value);
            return true;
        }
        return false;
    }

    private static bool TrySetKismetStringExpr(object scriptText, string memberName, string replacement)
    {
        object? expr = TryReadMemberObject(scriptText, memberName);
        if (expr is null) return false;
        if (expr is string)
        {
            return TrySetMemberStringOrFString(scriptText, memberName, replacement);
        }
        if (expr is FString)
        {
            return TrySetMemberStringOrFString(scriptText, memberName, replacement);
        }

        string typeName = expr.GetType().Name;
        if (!typeName.Contains("StringConst", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        bool needsUnicode = replacement.Any(c => c > 0x7F);
        bool isUnicodeExpr = typeName.Contains("UnicodeStringConst", StringComparison.OrdinalIgnoreCase);
        if (needsUnicode && !isUnicodeExpr)
        {
            // EX_StringConst serializes ANSI/ASCII bytes in UE/UAssetAPI and would replace Georgian with '?'.
            // Upgrade the expression node to EX_UnicodeStringConst so UTF-16LE bytes are emitted cleanly.
            var unicodeType = typeof(UAsset).Assembly.GetType("UAssetAPI.Kismet.Bytecode.Expressions.EX_UnicodeStringConst", false, true);
            if (unicodeType != null)
            {
                try
                {
                    object? unicodeExpr = Activator.CreateInstance(unicodeType);
                    if (unicodeExpr != null && TrySetMemberStringOrFString(unicodeExpr, "Value", replacement))
                    {
                        if (TrySetMemberObject(scriptText, memberName, unicodeExpr))
                        {
                            return true;
                        }
                    }
                }
                catch
                {
                    // Fall back to direct Value mutation if type construction differs
                }
            }
        }

        return TrySetMemberStringOrFString(expr, "Value", replacement);
    }

    private static bool IsBlueprintPackagePath(string relPath)
    {
        string p = relPath.Replace('\\', '/').ToLowerInvariant();
        while (p.StartsWith("../", StringComparison.Ordinal)) p = p[3..];
        p = p.TrimStart('/');
        string file = Path.GetFileNameWithoutExtension(p);
        return p.Contains("/blueprints/")
            || p.StartsWith("blueprints/")
            || p.Contains("/bp/")
            || p.StartsWith("bp/")
            || p.Contains("/widgets/")
            || p.Contains("/umg/")
            || p.Contains("/hud/")
            || p.Contains("/menus/")
            || file.StartsWith("bp_")
            || file.StartsWith("wbp_")
            || file.StartsWith("w_");
    }

    private static bool IsScriptObjectOrCollectionType(Type t)
    {
        string ns = t.Namespace ?? string.Empty;
        return ns.StartsWith("UAssetAPI.Kismet", StringComparison.Ordinal);
    }

    private static void WalkKismetNodeForTextConsts(
        object? node,
        string fileNs,
        string funcPrefix,
        string relPath,
        string? expClass,
        string? objName,
        string? ueVer,
        List<ExtractedEntryDto> results,
        HashSet<string> dedupe,
        HashSet<object> visited,
        ref int textConstIndex,
        ref int ftextFound,
        ref int kismetTextFound,
        int depth
    )
    {
        if (node is null || depth > 48) return;
        Type nodeType = node.GetType();
        if (nodeType.IsPrimitive || node is string || node is decimal || nodeType.IsEnum) return;
        if (!visited.Add(node)) return;

        if (node is System.Collections.IEnumerable enumerable && nodeType != typeof(string))
        {
            foreach (object? item in enumerable)
            {
                WalkKismetNodeForTextConsts(item, fileNs, funcPrefix, relPath, expClass, objName, ueVer, results, dedupe, visited, ref textConstIndex, ref ftextFound, ref kismetTextFound, depth + 1);
            }
            return;
        }

        string typeName = nodeType.Name;
        if (string.Equals(typeName, "EX_TextConst", StringComparison.Ordinal))
        {
            object? scriptText = TryReadMemberObject(node, "Value");
            if (scriptText != null)
            {
                string literalType = TryReadMemberString(scriptText, "TextLiteralType") ?? "Unknown";
                if (!string.Equals(literalType, "Empty", StringComparison.OrdinalIgnoreCase)
                    && !string.Equals(literalType, "StringTableEntry", StringComparison.OrdinalIgnoreCase))
                {
                    string? rawNs = TryExtractKismetStringExpr(TryReadMemberObject(scriptText, "LocalizedNamespace"));
                    string? rawKey = TryExtractKismetStringExpr(TryReadMemberObject(scriptText, "LocalizedKey"));
                    string? locSrc = TryExtractKismetStringExpr(TryReadMemberObject(scriptText, "LocalizedSource"));
                    string? invSrc = TryExtractKismetStringExpr(TryReadMemberObject(scriptText, "InvariantLiteralString"));
                    string? litSrc = TryExtractKismetStringExpr(TryReadMemberObject(scriptText, "LiteralString"));

                    string? text = !string.IsNullOrWhiteSpace(locSrc)
                        ? locSrc
                        : !string.IsNullOrWhiteSpace(invSrc)
                            ? invSrc
                            : litSrc;

                    if (!string.IsNullOrWhiteSpace(text) && LooksLikeReadableSentence(text))
                    {
                        string effectiveNs = !string.IsNullOrWhiteSpace(rawNs) ? rawNs! : fileNs;
                        string baseKey = $"{funcPrefix}.EX_TextConst[{textConstIndex}]";
                        string effectiveKey = !string.IsNullOrWhiteSpace(rawKey)
                            ? $"{baseKey}::{rawKey.Trim()}"
                            : baseKey;
                        textConstIndex++;
                        ftextFound++;
                        kismetTextFound++;
                        AddIfValid(
                            effectiveNs,
                            effectiveKey,
                            text,
                            "NormalExport",
                            relPath,
                            results,
                            dedupe,
                            sourceKind: "ftext",
                            historyType: $"ScriptText:{literalType}",
                            exportClass: expClass,
                            objectPath: objName,
                            owningPackage: relPath,
                            namespaceRaw: rawNs,
                            cultureInvariant: string.Equals(literalType, "InvariantText", StringComparison.OrdinalIgnoreCase),
                            ueVersion: ueVer
                        );
                    }
                }
            }
            return;
        }

        if (!IsScriptObjectOrCollectionType(nodeType)) return;

        var flags = System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance;
        foreach (var field in nodeType.GetFields(flags))
        {
            if (field.FieldType.IsPrimitive || field.FieldType == typeof(string) || field.FieldType.IsEnum) continue;
            object? val = null;
            try { val = field.GetValue(node); } catch { }
            if (val != null)
            {
                WalkKismetNodeForTextConsts(val, fileNs, funcPrefix, relPath, expClass, objName, ueVer, results, dedupe, visited, ref textConstIndex, ref ftextFound, ref kismetTextFound, depth + 1);
            }
        }
        foreach (var prop in nodeType.GetProperties(flags))
        {
            if (prop.GetIndexParameters().Length > 0) continue;
            if (prop.PropertyType.IsPrimitive || prop.PropertyType == typeof(string) || prop.PropertyType.IsEnum) continue;
            object? val = null;
            try { val = prop.GetValue(node); } catch { }
            if (val != null)
            {
                WalkKismetNodeForTextConsts(val, fileNs, funcPrefix, relPath, expClass, objName, ueVer, results, dedupe, visited, ref textConstIndex, ref ftextFound, ref kismetTextFound, depth + 1);
            }
        }
    }

    private static bool LooksLikeHexKeyOnly(string value)
    {
        string trimmed = value.Trim();
        if (trimmed.Length == 32 && trimmed.All(c => (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')))
        {
            return true;
        }
        return false;
    }

    private static void CollectProperties(
        PropertyData prop,
        string ns,
        string pathPrefix,
        string assetClass,
        string relPath,
        List<ExtractedEntryDto> results,
        HashSet<string> dedupe,
        string? exportClass = null,
        string? objectPath = null,
        string? ueVersion = null,
        int ftextCounter = 0
    )
    {
        int _dummy = ftextCounter;
        CollectPropertiesInternal(prop, ns, pathPrefix, assetClass, relPath, results, dedupe, exportClass, objectPath, ueVersion, ref _dummy);
    }

    private static void CollectPropertiesInternal(
        PropertyData prop,
        string ns,
        string pathPrefix,
        string assetClass,
        string relPath,
        List<ExtractedEntryDto> results,
        HashSet<string> dedupe,
        string? exportClass,
        string? objectPath,
        string? ueVersion,
        ref int ftextFound
    )
    {
        string propName = prop.Name?.ToString() ?? "Prop";
        string nextKey = string.IsNullOrEmpty(pathPrefix) ? propName : $"{pathPrefix}.{propName}";

        if (prop is TextPropertyData textProp)
        {
            string historyType = textProp.HistoryType.ToString();
            string? rawNs = TryReadMemberString(textProp, "Namespace");
            string effectiveNs = !string.IsNullOrWhiteSpace(rawNs) ? rawNs! : ns;
            string? tableId = TryReadMemberString(textProp, "TableId");
            string? cultureInv = textProp.CultureInvariantString?.Value;
            string? sourceStr = TryReadMemberString(textProp, "SourceString");
            string? rawVal = textProp.Value?.Value;

            if (textProp.HistoryType == TextHistoryType.StringTableEntry)
            {
                // Reference to an external StringTable; do not emit the lookup key as translatable text.
                return;
            }

            string? extractedText = null;
            string effectiveKey = nextKey;

            if (textProp.HistoryType == TextHistoryType.Base)
            {
                // In UAssetAPI, Base stores localized text across CultureInvariantString / SourceString / Value.
                // Prefer CultureInvariantString, then SourceString, then Value when it is readable text (not a bare GUID key).
                if (!string.IsNullOrWhiteSpace(cultureInv))
                {
                    extractedText = cultureInv;
                }
                else if (!string.IsNullOrWhiteSpace(sourceStr))
                {
                    extractedText = sourceStr;
                }
                else if (!string.IsNullOrWhiteSpace(rawVal) && !LooksLikeHexKeyOnly(rawVal))
                {
                    extractedText = rawVal;
                }

                // Preserve the FText key when distinct from readable text.
                if (!string.IsNullOrWhiteSpace(rawVal) && (LooksLikeHexKeyOnly(rawVal) || !string.Equals(rawVal, extractedText, StringComparison.Ordinal)))
                {
                    effectiveKey = $"{nextKey}::{rawVal.Trim()}";
                }
            }
            else if (textProp.HistoryType == TextHistoryType.None)
            {
                extractedText = !string.IsNullOrWhiteSpace(cultureInv)
                    ? cultureInv
                    : !string.IsNullOrWhiteSpace(sourceStr)
                        ? sourceStr
                        : (!string.IsNullOrWhiteSpace(rawVal) && !LooksLikeHexKeyOnly(rawVal) ? rawVal : null);
            }
            else
            {
                // OrderedFormat / NamedFormat / ArgumentFormat / Transform / TextGenerator / AsNumber / etc.
                extractedText = !string.IsNullOrWhiteSpace(cultureInv)
                    ? cultureInv
                    : !string.IsNullOrWhiteSpace(sourceStr)
                        ? sourceStr
                        : (!string.IsNullOrWhiteSpace(rawVal) && !LooksLikeHexKeyOnly(rawVal) ? rawVal : null);

                // Inspect nested SourceFmt / SourceValue TextPropertyData if exposed by this UAssetAPI version
                foreach (string nestedMember in new[] { "SourceFmt", "SourceValue" })
                {
                    if (TryReadMemberObject(textProp, nestedMember) is TextPropertyData nestedText)
                    {
                        CollectPropertiesInternal(nestedText, effectiveNs, $"{nextKey}.{nestedMember}", assetClass, relPath, results, dedupe, exportClass, objectPath, ueVersion, ref ftextFound);
                    }
                }

                // Inspect format Arguments array/dictionary for nested TextPropertyData values
                object? argsObj = TryReadMemberObject(textProp, "Arguments");
                if (argsObj is System.Collections.IEnumerable argsEnum && argsObj is not string)
                {
                    int argIdx = 0;
                    foreach (object? argItem in argsEnum)
                    {
                        if (argItem is null) { argIdx++; continue; }
                        if (argItem is TextPropertyData argText)
                        {
                            CollectPropertiesInternal(argText, effectiveNs, $"{nextKey}.Arg[{argIdx}]", assetClass, relPath, results, dedupe, exportClass, objectPath, ueVersion, ref ftextFound);
                        }
                        else
                        {
                            object? argVal = TryReadMemberObject(argItem, "ArgumentValue") ?? TryReadMemberObject(argItem, "Value");
                            if (argVal is TextPropertyData innerText)
                            {
                                string argName = TryReadMemberString(argItem, "Name") ?? argIdx.ToString();
                                CollectPropertiesInternal(innerText, effectiveNs, $"{nextKey}.Arg[{argName}]", assetClass, relPath, results, dedupe, exportClass, objectPath, ueVersion, ref ftextFound);
                            }
                        }
                        argIdx++;
                    }
                }
            }

            if (!string.IsNullOrWhiteSpace(extractedText) && LooksLikeReadableSentence(extractedText))
            {
                ftextFound++;
                AddIfValid(
                    effectiveNs,
                    effectiveKey,
                    extractedText,
                    assetClass,
                    relPath,
                    results,
                    dedupe,
                    sourceKind: "ftext",
                    historyType: historyType,
                    exportClass: exportClass,
                    objectPath: objectPath,
                    owningPackage: relPath,
                    namespaceRaw: rawNs,
                    cultureInvariant: textProp.CultureInvariantString != null,
                    tableId: tableId,
                    ueVersion: ueVersion
                );
            }
            return;
        }

        if (prop is StrPropertyData strProp)
        {
            string? val = strProp.Value?.Value;
            if (!string.IsNullOrWhiteSpace(val) && LooksLikeReadableSentence(val))
            {
                AddIfValid(
                    ns,
                    nextKey,
                    val,
                    assetClass,
                    relPath,
                    results,
                    dedupe,
                    sourceKind: "fstring",
                    exportClass: exportClass,
                    objectPath: objectPath,
                    owningPackage: relPath,
                    ueVersion: ueVersion
                );
            }
            return;
        }

        if (prop is StructPropertyData structProp && structProp.Value != null)
        {
            foreach (var child in structProp.Value)
            {
                CollectPropertiesInternal(child, ns, nextKey, assetClass, relPath, results, dedupe, exportClass, objectPath, ueVersion, ref ftextFound);
            }
            return;
        }

        if (prop is ArrayPropertyData arrProp && arrProp.Value != null)
        {
            for (int i = 0; i < arrProp.Value.Length; i++)
            {
                CollectPropertiesInternal(arrProp.Value[i], ns, $"{nextKey}[{i}]", assetClass, relPath, results, dedupe, exportClass, objectPath, ueVersion, ref ftextFound);
            }
            return;
        }

        if (prop is MapPropertyData mapProp && mapProp.Value != null)
        {
            int idx = 0;
            foreach (var kv in mapProp.Value)
            {
                if (kv.Value != null)
                {
                    CollectPropertiesInternal(kv.Value, ns, $"{nextKey}[{idx}]", assetClass, relPath, results, dedupe, exportClass, objectPath, ueVersion, ref ftextFound);
                }
                idx++;
            }
            return;
        }

        // Handle UE5 OptionalPropertyData, SetPropertyData, or custom wrapper properties exposing nested PropertyData items
        object? nestedPropData = TryReadMemberObject(prop, "Value") ?? TryReadMemberObject(prop, "Elements");
        if (nestedPropData is PropertyData innerProp && !ReferenceEquals(innerProp, prop))
        {
            CollectPropertiesInternal(innerProp, ns, nextKey, assetClass, relPath, results, dedupe, exportClass, objectPath, ueVersion, ref ftextFound);
        }
        else if (nestedPropData is System.Collections.IEnumerable propEnum && nestedPropData is not string)
        {
            int idx = 0;
            foreach (object? item in propEnum)
            {
                if (item is PropertyData itemProp && !ReferenceEquals(itemProp, prop))
                {
                    CollectPropertiesInternal(itemProp, ns, $"{nextKey}[{idx}]", assetClass, relPath, results, dedupe, exportClass, objectPath, ueVersion, ref ftextFound);
                }
                idx++;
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
        HashSet<string> dedupe,
        string? sourceKind = null,
        string? historyType = null,
        string? exportClass = null,
        string? objectPath = null,
        string? owningPackage = null,
        string? namespaceRaw = null,
        bool? cultureInvariant = null,
        string? tableId = null,
        string? ueVersion = null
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
            FilePath: filePath,
            SourceKind: sourceKind,
            HistoryType: historyType,
            ExportClass: exportClass,
            ObjectPath: objectPath,
            OwningPackage: owningPackage,
            NamespaceRaw: namespaceRaw,
            CultureInvariant: cultureInvariant,
            TableId: tableId,
            UeVersion: ueVersion
        ));
    }

    private static (bool Ok, string Value, int NextOffset) TryReadBinaryUeFString(byte[] data, int offset, int maxLen = 4096)
    {
        if (offset < 0 || offset + 4 > data.Length) return (false, string.Empty, offset);
        int rawLen = BitConverter.ToInt32(data, offset);
        int pos = offset + 4;
        if (rawLen == 0) return (true, string.Empty, pos);
        if (rawLen > 0)
        {
            if (rawLen > maxLen || pos + rawLen > data.Length) return (false, string.Empty, offset);
            // Valid UE ANSI/UTF-8 FString ends in NUL (0x00)
            if (data[pos + rawLen - 1] != 0) return (false, string.Empty, offset);
            // Reject control characters (except \t, \r, \n) inside ANSI strings
            for (int i = 0; i < rawLen - 1; i++)
            {
                byte b = data[pos + i];
                if (b < 0x20 && b != (byte)'\t' && b != (byte)'\r' && b != (byte)'\n')
                {
                    return (false, string.Empty, offset);
                }
            }
            string s = Encoding.UTF8.GetString(data, pos, rawLen - 1);
            return (true, s, pos + rawLen);
        }
        int charCount = -rawLen;
        int byteCount = charCount * 2;
        if (charCount <= 0 || charCount > maxLen || pos + byteCount > data.Length) return (false, string.Empty, offset);
        if (data[pos + byteCount - 2] != 0 || data[pos + byteCount - 1] != 0) return (false, string.Empty, offset);
        string u16 = Encoding.Unicode.GetString(data, pos, byteCount - 2);
        return (true, u16, pos + byteCount);
    }

    private static int TryExtractBinaryFallbackFTextFromUexp(
        string uexpPath,
        string relPath,
        List<ExtractedEntryDto> entries,
        HashSet<string> dedupe,
        ref int ftextValuesDiscovered
    )
    {
        if (!File.Exists(uexpPath)) return 0;
        byte[] data = File.ReadAllBytes(uexpPath);
        if (data.Length < 20 || data.Length > 16 * 1024 * 1024) return 0;

        string fileNs = Path.GetFileNameWithoutExtension(relPath);
        int found = 0;
        // Scan for cooked UE4/UE5 FText::Base pattern: Flags (uint32 < 16), HistoryType=0x00, Namespace (FString), Key (FString 1..96), SourceString (FString)
        for (int i = 0; i <= data.Length - 20; i++)
        {
            uint flags = BitConverter.ToUInt32(data, i);
            if (flags > 15) continue;
            byte historyType = data[i + 4];
            if (historyType != 0x00) continue;

            var (okNs, nsStr, posAfterNs) = TryReadBinaryUeFString(data, i + 5, 128);
            if (!okNs) continue;
            var (okKey, keyStr, posAfterKey) = TryReadBinaryUeFString(data, posAfterNs, 128);
            if (!okKey || string.IsNullOrWhiteSpace(keyStr)) continue;
            // UE FText Key is typically 32 hex chars or a clean identifier key without whitespace
            if (keyStr.Length < 6 || keyStr.Any(c => char.IsControl(c) || char.IsWhiteSpace(c))) continue;

            var (okSrc, srcStr, posAfterSrc) = TryReadBinaryUeFString(data, posAfterKey, 4096);
            if (!okSrc || string.IsNullOrWhiteSpace(srcStr)) continue;
            if (!LooksLikeReadableSentence(srcStr)) continue;

            string effectiveNs = string.IsNullOrWhiteSpace(nsStr) ? fileNs : nsStr.Trim();
            ftextValuesDiscovered++;
            found++;
            AddIfValid(
                effectiveNs,
                $"BinaryFallback.{keyStr.Trim()}",
                srcStr,
                "NormalExport",
                relPath,
                entries,
                dedupe,
                sourceKind: "ftext",
                historyType: "BinaryFallback_Base",
                exportClass: "UnparsedUexpFallback",
                objectPath: Path.GetFileNameWithoutExtension(relPath),
                owningPackage: relPath,
                namespaceRaw: string.IsNullOrWhiteSpace(nsStr) ? null : nsStr,
                cultureInvariant: false,
                ueVersion: "UE4/UE5_Fallback"
            );
            i = posAfterSrc - 1;
        }
        return found;
    }

    private static string[] ResolveExtractStringsFileList(string input, string? fileListPath, string? skipListPath)
    {
        HashSet<string>? skipSet = null;
        if (!string.IsNullOrWhiteSpace(skipListPath) && File.Exists(skipListPath))
        {
            var rawSkip = JsonSerializer.Deserialize<string[]>(File.ReadAllText(skipListPath)) ?? Array.Empty<string>();
            skipSet = new HashSet<string>(
                rawSkip.Select(p => Path.GetFullPath(Path.IsPathRooted(p) ? p : Path.Combine(input, p))),
                StringComparer.OrdinalIgnoreCase
            );
        }

        string[] candidates;
        if (!string.IsNullOrWhiteSpace(fileListPath) && File.Exists(fileListPath))
        {
            var rawList = JsonSerializer.Deserialize<string[]>(File.ReadAllText(fileListPath)) ?? Array.Empty<string>();
            candidates = rawList
                .Select(p => Path.GetFullPath(Path.IsPathRooted(p) ? p : Path.Combine(input, p)))
                .Where(p => File.Exists(p) && p.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();
        }
        else if (File.Exists(input))
        {
            candidates = new[] { input };
        }
        else
        {
            candidates = Directory.GetFiles(input, "*.uasset", SearchOption.AllDirectories);
        }

        if (skipSet != null && skipSet.Count > 0)
        {
            return candidates.Where(c => !skipSet.Contains(Path.GetFullPath(c))).ToArray();
        }
        return candidates;
    }

    private static int RunExtractStrings(string[] args)
    {
        if (args.Length < 2) return WriteError("Usage: extract-strings <inputPathOrDir> <outputJsonPath> [--include-normal-exports] [--file-list <json>] [--skip-list <json>]");
        string input = Path.GetFullPath(args[0]);
        string outputJson = Path.GetFullPath(args[1]);
        bool includeNormalExports = args.Any(a => string.Equals(a, "--include-normal-exports", StringComparison.OrdinalIgnoreCase));
        string? fileListPath = null;
        string? skipListPath = null;
        for (int i = 2; i < args.Length - 1; i++)
        {
            if (string.Equals(args[i], "--file-list", StringComparison.OrdinalIgnoreCase)) fileListPath = Path.GetFullPath(args[i + 1]);
            else if (string.Equals(args[i], "--skip-list", StringComparison.OrdinalIgnoreCase)) skipListPath = Path.GetFullPath(args[i + 1]);
        }

        if (!File.Exists(input) && !Directory.Exists(input))
        {
            return WriteError($"Input path does not exist: {input}");
        }

        string rootDir = File.Exists(input) ? Path.GetDirectoryName(input) ?? "." : input;
        string[] files = ResolveExtractStringsFileList(input, fileListPath, skipListPath);

        var entries = new List<ExtractedEntryDto>();
        var warnings = new List<string>();
        var failedPackages = new List<object>();
        var dedupe = new HashSet<string>(StringComparer.Ordinal);
        int parsedAssets = 0;
        int uexpFilesFound = 0;
        int exportsInspected = 0;
        int ftextValuesDiscovered = 0;
        int kismetTextConstantsFound = 0;
        int blueprintPackagesDiscovered = 0;
        int blueprintPackagesParsed = 0;
        int binaryFallbackRecoveredCount = 0;

        foreach (string file in files)
        {
            string relPath = Path.GetRelativePath(rootDir, file).Replace('\\', '/');
            string companionUexp = Path.ChangeExtension(file, ".uexp");
            if (File.Exists(companionUexp)) uexpFilesFound++;
            bool isBpPath = IsBlueprintPackagePath(relPath);
            if (isBpPath) blueprintPackagesDiscovered++;

            var (asset, ver, err) = TryLoadUAsset(file);
            if (asset is null)
            {
                int fallbackFound = TryExtractBinaryFallbackFTextFromUexp(companionUexp, relPath, entries, dedupe, ref ftextValuesDiscovered);
                if (fallbackFound > 0)
                {
                    binaryFallbackRecoveredCount += fallbackFound;
                    parsedAssets++;
                    if (isBpPath) blueprintPackagesParsed++;
                    warnings.Add($"{relPath}: UAssetAPI failed ({err ?? "parse error"}); recovered {fallbackFound} structured FText record(s) via binary .uexp fallback.");
                    continue;
                }

                string reason = err ?? "Unable to parse cooked .uasset package.";
                if (!File.Exists(companionUexp))
                {
                    reason += " (companion .uexp file missing)";
                }
                warnings.Add($"{relPath}: {reason}");
                failedPackages.Add(new { path = relPath, reason });
                continue;
            }

            parsedAssets++;
            bool isBpPackage = isBpPath;
            string? ueVer = ver?.ToString();
            string fileNs = Path.GetFileNameWithoutExtension(file);
            var visitedKismet = new HashSet<object>(ReferenceEqualityComparer.Instance);
            int kismetIdx = 0;

            foreach (var export in asset.Exports)
            {
                exportsInspected++;
                string? expClass = export.GetExportClassType()?.ToString();
                string? objName = export.ObjectName?.ToString();
                if (!isBpPackage && expClass != null && (expClass.Contains("Blueprint", StringComparison.OrdinalIgnoreCase) || expClass.Contains("Widget", StringComparison.OrdinalIgnoreCase) || string.Equals(expClass, "Function", StringComparison.OrdinalIgnoreCase)))
                {
                    isBpPackage = true;
                }

                if (export is StringTableExport st && st.Table != null)
                {
                    string tableNs = st.Table.TableNamespace?.Value ?? fileNs;
                    foreach (var kv in st.Table)
                    {
                        string k = kv.Key?.Value ?? kv.Key?.ToString() ?? string.Empty;
                        string v = kv.Value?.Value ?? kv.Value?.ToString() ?? string.Empty;
                        AddIfValid(tableNs, k, v, "StringTable", relPath, entries, dedupe, sourceKind: "string_table", exportClass: expClass, objectPath: objName, owningPackage: relPath, ueVersion: ueVer);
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
                            CollectPropertiesInternal(col, fileNs, rowKey, "DataTable", relPath, entries, dedupe, expClass, objName, ueVer, ref ftextValuesDiscovered);
                        }
                    }
                }
                else if (includeNormalExports)
                {
                    if (export is NormalExport norm && norm.Data != null)
                    {
                        string exportPrefix = norm.ObjectName?.ToString() ?? string.Empty;
                        foreach (var prop in norm.Data)
                        {
                            CollectPropertiesInternal(prop, fileNs, exportPrefix, "NormalExport", relPath, entries, dedupe, expClass, objName, ueVer, ref ftextValuesDiscovered);
                        }
                    }

                    // Inspect Blueprint Kismet bytecode (FunctionExport.ScriptBytecode) for EX_TextConst literals
                    object? bytecode = TryReadMemberObject(export, "ScriptBytecode");
                    if (bytecode != null)
                    {
                        string funcPrefix = objName ?? "Function";
                        WalkKismetNodeForTextConsts(bytecode, fileNs, funcPrefix, relPath, expClass ?? export.GetType().Name, objName, ueVer, entries, dedupe, visitedKismet, ref kismetIdx, ref ftextValuesDiscovered, ref kismetTextConstantsFound, 0);
                    }
                }
            }

            if (isBpPackage)
            {
                if (!isBpPath) blueprintPackagesDiscovered++;
                blueprintPackagesParsed++;
            }
        }

        string? outDir = Path.GetDirectoryName(outputJson);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);
        File.WriteAllText(outputJson, JsonSerializer.Serialize(new
        {
            ok = true,
            examinedAssets = files.Length,
            parsedAssets,
            uexpFilesFound,
            exportsInspected,
            ftextValuesDiscovered,
            kismetTextConstantsFound,
            blueprintPackagesDiscovered,
            blueprintPackagesParsed,
            binaryFallbackRecoveredCount,
            entryCount = entries.Count,
            entries,
            warnings,
            failedPackages,
        }, JsonOpts));

        return WriteJson(new
        {
            ok = true,
            examinedAssets = files.Length,
            parsedAssets,
            uexpFilesFound,
            exportsInspected,
            ftextValuesDiscovered,
            kismetTextConstantsFound,
            blueprintPackagesDiscovered,
            blueprintPackagesParsed,
            binaryFallbackRecoveredCount,
            entryCount = entries.Count,
            outputJson,
            warningCount = warnings.Count,
            failedPackageCount = failedPackages.Count,
        });
    }

    private static string NormalizeWhitespaceForMatch(string? input)
    {
        if (string.IsNullOrWhiteSpace(input)) return string.Empty;
        var sb = new StringBuilder(input.Length);
        bool prevSpace = false;
        foreach (char ch in input.Trim())
        {
            if (char.IsWhiteSpace(ch))
            {
                if (!prevSpace)
                {
                    sb.Append(' ');
                    prevSpace = true;
                }
            }
            else
            {
                sb.Append(ch);
                prevSpace = false;
            }
        }
        return sb.ToString();
    }

    private static string StripHelperKeyPrefix(string rawKey)
    {
        string trimmed = rawKey.Trim();
        int sepIdx = trimmed.LastIndexOf("::", StringComparison.Ordinal);
        if (sepIdx >= 0 && sepIdx + 2 < trimmed.Length)
        {
            return trimmed[(sepIdx + 2)..].Trim();
        }
        if (trimmed.StartsWith("BinaryFallback.", StringComparison.OrdinalIgnoreCase) && trimmed.Length > "BinaryFallback.".Length)
        {
            return trimmed["BinaryFallback.".Length..].Trim();
        }
        return trimmed;
    }

    private static bool TryResolveCandidate(
        string ns,
        IReadOnlyList<string?> keys,
        string? source,
        Dictionary<string, ImportUpdateCandidate> byNamespaceKey,
        Dictionary<string, ImportUpdateCandidate> byKey,
        Dictionary<string, ImportUpdateCandidate> bySource,
        Dictionary<string, ImportUpdateCandidate> byNormSource,
        out ImportUpdateCandidate? matched
    )
    {
        string normalizedNs = string.IsNullOrWhiteSpace(ns) ? "Default" : ns.Trim();
        foreach (string? rawKey in keys)
        {
            if (string.IsNullOrWhiteSpace(rawKey)) continue;
            string trimmed = rawKey.Trim();
            string composite = $"{normalizedNs}\0{trimmed}";
            if (byNamespaceKey.TryGetValue(composite, out var c1) && !string.IsNullOrWhiteSpace(c1.TranslatedText))
            {
                c1.Matched = true;
                matched = c1;
                return true;
            }
            if (!string.Equals(normalizedNs, "Default", StringComparison.OrdinalIgnoreCase))
            {
                string defaultComp = $"Default\0{trimmed}";
                if (byNamespaceKey.TryGetValue(defaultComp, out var cDef) && !string.IsNullOrWhiteSpace(cDef.TranslatedText))
                {
                    cDef.Matched = true;
                    matched = cDef;
                    return true;
                }
            }
            if (byKey.TryGetValue(trimmed, out var c2) && !string.IsNullOrWhiteSpace(c2.TranslatedText))
            {
                c2.Matched = true;
                matched = c2;
                return true;
            }
        }

        if (!string.IsNullOrWhiteSpace(source))
        {
            string trimmedSrc = source.Trim();
            if (bySource.TryGetValue(trimmedSrc, out var c3) && !string.IsNullOrWhiteSpace(c3.TranslatedText))
            {
                c3.Matched = true;
                matched = c3;
                return true;
            }
            string normSrc = NormalizeWhitespaceForMatch(trimmedSrc);
            if (!string.IsNullOrEmpty(normSrc) && byNormSource.TryGetValue(normSrc, out var c4) && !string.IsNullOrWhiteSpace(c4.TranslatedText))
            {
                c4.Matched = true;
                matched = c4;
                return true;
            }
        }

        matched = null;
        return false;
    }

    private static int UpdateProperties(
        PropertyData prop,
        string ns,
        string pathPrefix,
        Dictionary<string, ImportUpdateCandidate> byNamespaceKey,
        Dictionary<string, ImportUpdateCandidate> byKey,
        Dictionary<string, ImportUpdateCandidate> bySource,
        Dictionary<string, ImportUpdateCandidate> byNormSource,
        List<string> appliedReplacements
    )
    {
        int updated = 0;
        string propName = prop.Name?.ToString() ?? "Prop";
        string nextKey = string.IsNullOrEmpty(pathPrefix) ? propName : $"{pathPrefix}.{propName}";

        if (prop is TextPropertyData textProp)
        {
            if (textProp.HistoryType == TextHistoryType.StringTableEntry)
            {
                return updated;
            }

            string? rawNs = TryReadMemberString(textProp, "Namespace");
            string effectiveNs = !string.IsNullOrWhiteSpace(rawNs) ? rawNs! : ns;
            string? cultureInv = textProp.CultureInvariantString?.Value;
            string? sourceStr = TryReadMemberString(textProp, "SourceString");
            string? rawVal = textProp.Value?.Value;

            string? src = !string.IsNullOrWhiteSpace(cultureInv)
                ? cultureInv
                : !string.IsNullOrWhiteSpace(sourceStr)
                    ? sourceStr
                    : (!string.IsNullOrWhiteSpace(rawVal) && !LooksLikeHexKeyOnly(rawVal) ? rawVal : null);

            string? trimmedRawVal = string.IsNullOrWhiteSpace(rawVal) ? null : rawVal.Trim();
            string effectiveKey = trimmedRawVal != null && (LooksLikeHexKeyOnly(trimmedRawVal) || !string.Equals(trimmedRawVal, src, StringComparison.Ordinal))
                ? $"{nextKey}::{trimmedRawVal}"
                : nextKey;

            if (TryResolveCandidate(
                    effectiveNs,
                    new[] { effectiveKey, nextKey, trimmedRawVal },
                    src,
                    byNamespaceKey,
                    byKey,
                    bySource,
                    byNormSource,
                    out var matched) && matched is not null)
            {
                string replacement = matched.TranslatedText;
                if (textProp.HistoryType == TextHistoryType.Base)
                {
                    // Preserve FText lookup identity in Value when Value is the GUID/key; update localized text fields.
                    textProp.CultureInvariantString = MakeUeString(replacement);
                    TrySetMemberStringOrFString(textProp, "SourceString", replacement);
                    if (!string.IsNullOrWhiteSpace(rawVal) && !LooksLikeHexKeyOnly(rawVal) && string.IsNullOrWhiteSpace(cultureInv) && string.IsNullOrWhiteSpace(sourceStr))
                    {
                        textProp.Value = MakeUeString(replacement);
                    }
                    appliedReplacements.Add(replacement);
                    updated++;
                }
                else
                {
                    textProp.CultureInvariantString = MakeUeString(replacement);
                    TrySetMemberStringOrFString(textProp, "SourceString", replacement);
                    if (textProp.HistoryType == TextHistoryType.None && textProp.Value != null && !LooksLikeHexKeyOnly(textProp.Value.Value ?? string.Empty))
                    {
                        textProp.Value = MakeUeString(replacement);
                    }
                    appliedReplacements.Add(replacement);
                    updated++;
                }
            }

            if (textProp.HistoryType != TextHistoryType.Base && textProp.HistoryType != TextHistoryType.None)
            {
                foreach (string nestedMember in new[] { "SourceFmt", "SourceValue" })
                {
                    if (TryReadMemberObject(textProp, nestedMember) is TextPropertyData nestedText)
                    {
                        updated += UpdateProperties(nestedText, effectiveNs, $"{nextKey}.{nestedMember}", byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements);
                    }
                }

                object? argsObj = TryReadMemberObject(textProp, "Arguments");
                if (argsObj is System.Collections.IEnumerable argsEnum && argsObj is not string)
                {
                    int argIdx = 0;
                    foreach (object? argItem in argsEnum)
                    {
                        if (argItem is null) { argIdx++; continue; }
                        if (argItem is TextPropertyData argText)
                        {
                            updated += UpdateProperties(argText, effectiveNs, $"{nextKey}.Arg[{argIdx}]", byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements);
                        }
                        else
                        {
                            object? argVal = TryReadMemberObject(argItem, "ArgumentValue") ?? TryReadMemberObject(argItem, "Value");
                            if (argVal is TextPropertyData innerText)
                            {
                                string argName = TryReadMemberString(argItem, "Name") ?? argIdx.ToString();
                                updated += UpdateProperties(innerText, effectiveNs, $"{nextKey}.Arg[{argName}]", byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements);
                            }
                        }
                        argIdx++;
                    }
                }
            }

            return updated;
        }

        if (prop is StrPropertyData strProp)
        {
            string? src = strProp.Value?.Value;
            if (TryResolveCandidate(ns, new[] { nextKey }, src, byNamespaceKey, byKey, bySource, byNormSource, out var matched) && matched is not null)
            {
                strProp.Value = MakeUeString(matched.TranslatedText);
                appliedReplacements.Add(matched.TranslatedText);
                updated++;
            }
            return updated;
        }

        if (prop is StructPropertyData structProp && structProp.Value != null)
        {
            foreach (var child in structProp.Value)
            {
                updated += UpdateProperties(child, ns, nextKey, byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements);
            }
            return updated;
        }

        if (prop is ArrayPropertyData arrProp && arrProp.Value != null)
        {
            for (int i = 0; i < arrProp.Value.Length; i++)
            {
                updated += UpdateProperties(arrProp.Value[i], ns, $"{nextKey}[{i}]", byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements);
            }
            return updated;
        }

        if (prop is MapPropertyData mapProp && mapProp.Value != null)
        {
            int idx = 0;
            foreach (var kv in mapProp.Value)
            {
                if (kv.Value != null)
                {
                    updated += UpdateProperties(kv.Value, ns, $"{nextKey}[{idx}]", byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements);
                }
                idx++;
            }
            return updated;
        }

        object? nestedPropData = TryReadMemberObject(prop, "Value") ?? TryReadMemberObject(prop, "Elements");
        if (nestedPropData is PropertyData innerProp && !ReferenceEquals(innerProp, prop))
        {
            updated += UpdateProperties(innerProp, ns, nextKey, byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements);
        }
        else if (nestedPropData is System.Collections.IEnumerable propEnum && nestedPropData is not string)
        {
            int idx = 0;
            foreach (object? item in propEnum)
            {
                if (item is PropertyData itemProp && !ReferenceEquals(itemProp, prop))
                {
                    updated += UpdateProperties(itemProp, ns, $"{nextKey}[{idx}]", byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements);
                }
                idx++;
            }
        }

        return updated;
    }

    private static int UpdateKismetNodeForTextConsts(
        object? node,
        string fileNs,
        string funcPrefix,
        HashSet<object> visited,
        ref int textConstIndex,
        Dictionary<string, ImportUpdateCandidate> byNamespaceKey,
        Dictionary<string, ImportUpdateCandidate> byKey,
        Dictionary<string, ImportUpdateCandidate> bySource,
        Dictionary<string, ImportUpdateCandidate> byNormSource,
        List<string> appliedReplacements,
        int depth
    )
    {
        if (node is null || depth > 48) return 0;
        Type nodeType = node.GetType();
        if (nodeType.IsPrimitive || node is string || node is decimal || nodeType.IsEnum) return 0;
        if (!visited.Add(node)) return 0;

        int updated = 0;
        if (node is System.Collections.IEnumerable enumerable && nodeType != typeof(string))
        {
            foreach (object? item in enumerable)
            {
                updated += UpdateKismetNodeForTextConsts(item, fileNs, funcPrefix, visited, ref textConstIndex, byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements, depth + 1);
            }
            return updated;
        }

        string typeName = nodeType.Name;
        if (string.Equals(typeName, "EX_TextConst", StringComparison.Ordinal))
        {
            object? scriptText = TryReadMemberObject(node, "Value");
            if (scriptText != null)
            {
                string literalType = TryReadMemberString(scriptText, "TextLiteralType") ?? "Unknown";
                if (!string.Equals(literalType, "Empty", StringComparison.OrdinalIgnoreCase)
                    && !string.Equals(literalType, "StringTableEntry", StringComparison.OrdinalIgnoreCase))
                {
                    string? rawNs = TryExtractKismetStringExpr(TryReadMemberObject(scriptText, "LocalizedNamespace"));
                    string? rawKey = TryExtractKismetStringExpr(TryReadMemberObject(scriptText, "LocalizedKey"));
                    string? locSrc = TryExtractKismetStringExpr(TryReadMemberObject(scriptText, "LocalizedSource"));
                    string? invSrc = TryExtractKismetStringExpr(TryReadMemberObject(scriptText, "InvariantLiteralString"));
                    string? litSrc = TryExtractKismetStringExpr(TryReadMemberObject(scriptText, "LiteralString"));

                    string? text = null;
                    string? targetFieldName = null;
                    if (!string.IsNullOrWhiteSpace(locSrc))
                    {
                        text = locSrc;
                        targetFieldName = "LocalizedSource";
                    }
                    else if (!string.IsNullOrWhiteSpace(invSrc))
                    {
                        text = invSrc;
                        targetFieldName = "InvariantLiteralString";
                    }
                    else if (!string.IsNullOrWhiteSpace(litSrc))
                    {
                        text = litSrc;
                        targetFieldName = "LiteralString";
                    }

                    if (!string.IsNullOrWhiteSpace(text) && LooksLikeReadableSentence(text))
                    {
                        string effectiveNs = !string.IsNullOrWhiteSpace(rawNs) ? rawNs! : fileNs;
                        string baseKey = $"{funcPrefix}.EX_TextConst[{textConstIndex}]";
                        string effectiveKey = !string.IsNullOrWhiteSpace(rawKey)
                            ? $"{baseKey}::{rawKey.Trim()}"
                            : baseKey;
                        textConstIndex++;

                        if (targetFieldName != null && TryResolveCandidate(
                                effectiveNs,
                                new[] { effectiveKey, baseKey, rawKey?.Trim() },
                                text,
                                byNamespaceKey,
                                byKey,
                                bySource,
                                byNormSource,
                                out var matched) && matched is not null)
                        {
                            if (TrySetKismetStringExpr(scriptText, targetFieldName, matched.TranslatedText))
                            {
                                appliedReplacements.Add(matched.TranslatedText);
                                updated++;
                            }
                        }
                    }
                }
            }
            return updated;
        }

        if (!IsScriptObjectOrCollectionType(nodeType)) return 0;

        var flags = System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance;
        foreach (var field in nodeType.GetFields(flags))
        {
            if (field.FieldType.IsPrimitive || field.FieldType == typeof(string) || field.FieldType.IsEnum) continue;
            object? val = null;
            try { val = field.GetValue(node); } catch { }
            if (val != null)
            {
                updated += UpdateKismetNodeForTextConsts(val, fileNs, funcPrefix, visited, ref textConstIndex, byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements, depth + 1);
            }
        }
        foreach (var prop in nodeType.GetProperties(flags))
        {
            if (prop.GetIndexParameters().Length > 0) continue;
            if (prop.PropertyType.IsPrimitive || prop.PropertyType == typeof(string) || prop.PropertyType.IsEnum) continue;
            object? val = null;
            try { val = prop.GetValue(node); } catch { }
            if (val != null)
            {
                updated += UpdateKismetNodeForTextConsts(val, fileNs, funcPrefix, visited, ref textConstIndex, byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements, depth + 1);
            }
        }

        return updated;
    }

    private static byte[] EncodeBinaryUeFString(string value)
    {
        if (string.IsNullOrEmpty(value))
        {
            return BitConverter.GetBytes(0);
        }
        bool isAscii = value.All(c => c <= 0x7F);
        if (isAscii)
        {
            byte[] ascii = Encoding.ASCII.GetBytes(value + '\0');
            byte[] buf = new byte[4 + ascii.Length];
            Buffer.BlockCopy(BitConverter.GetBytes(ascii.Length), 0, buf, 0, 4);
            Buffer.BlockCopy(ascii, 0, buf, 4, ascii.Length);
            return buf;
        }
        byte[] u16 = Encoding.Unicode.GetBytes(value + '\0');
        int charCount = (value.Length + 1);
        byte[] outBuf = new byte[4 + u16.Length];
        Buffer.BlockCopy(BitConverter.GetBytes(-charCount), 0, outBuf, 0, 4);
        Buffer.BlockCopy(u16, 0, outBuf, 4, u16.Length);
        return outBuf;
    }

    private static (byte[] PatchedBuffer, int UpdatedCount) PatchBinaryFallbackFTextInBuffer(
        byte[] data,
        string fileNs,
        Dictionary<string, ImportUpdateCandidate> byNamespaceKey,
        Dictionary<string, ImportUpdateCandidate> byKey,
        Dictionary<string, ImportUpdateCandidate> bySource,
        Dictionary<string, ImportUpdateCandidate> byNormSource,
        List<string> appliedReplacements
    )
    {
        if (data.Length < 20) return (data, 0);
        var chunks = new List<byte>();
        int cursor = 0;
        int foundUpdated = 0;

        for (int i = 0; i <= data.Length - 20; i++)
        {
            uint flags = BitConverter.ToUInt32(data, i);
            if (flags > 15) continue;
            byte historyType = data[i + 4];
            if (historyType != 0x00) continue;

            var (okNs, nsStr, posAfterNs) = TryReadBinaryUeFString(data, i + 5, 128);
            if (!okNs) continue;
            var (okKey, keyStr, posAfterKey) = TryReadBinaryUeFString(data, posAfterNs, 128);
            if (!okKey || string.IsNullOrWhiteSpace(keyStr)) continue;
            if (keyStr.Length < 6 || keyStr.Any(c => char.IsControl(c) || char.IsWhiteSpace(c))) continue;

            var (okSrc, srcStr, posAfterSrc) = TryReadBinaryUeFString(data, posAfterKey, 4096);
            if (!okSrc || string.IsNullOrWhiteSpace(srcStr)) continue;
            if (!LooksLikeReadableSentence(srcStr)) continue;

            string effectiveNs = string.IsNullOrWhiteSpace(nsStr) ? fileNs : nsStr.Trim();
            string cleanKey = keyStr.Trim();
            string binaryKey = $"BinaryFallback.{cleanKey}";

            if (TryResolveCandidate(
                    effectiveNs,
                    new[] { binaryKey, cleanKey },
                    srcStr,
                    byNamespaceKey,
                    byKey,
                    bySource,
                    byNormSource,
                    out var matched) && matched is not null)
            {
                if (posAfterKey > cursor)
                {
                    chunks.AddRange(data.AsSpan(cursor, posAfterKey - cursor).ToArray());
                }
                chunks.AddRange(EncodeBinaryUeFString(matched.TranslatedText));
                cursor = posAfterSrc;
                foundUpdated++;
                appliedReplacements.Add(matched.TranslatedText);
            }

            i = posAfterSrc - 1;
        }

        if (foundUpdated == 0) return (data, 0);
        if (cursor < data.Length)
        {
            chunks.AddRange(data.AsSpan(cursor, data.Length - cursor).ToArray());
        }
        return (chunks.ToArray(), foundUpdated);
    }

    private static bool VerifyAppliedUnicodePayloads(byte[] targetBytes, List<string> appliedReplacements)
    {
        var nonAscii = appliedReplacements
            .Select(s => s.Trim())
            .Where(s => s.Length > 0 && s.Any(c => c > 0x7F))
            .Distinct(StringComparer.Ordinal)
            .ToList();
        if (nonAscii.Count == 0) return true;

        var span = targetBytes.AsSpan();
        foreach (string text in nonAscii)
        {
            byte[] utf16Probe = Encoding.Unicode.GetBytes(text);
            if (span.IndexOf(utf16Probe) >= 0) continue;
            if (text.Contains('\n'))
            {
                byte[] crlfProbe = Encoding.Unicode.GetBytes(text.Replace("\r\n", "\n").Replace("\n", "\r\n"));
                if (span.IndexOf(crlfProbe) >= 0) continue;
                var lines = text.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
                    .Select(l => l.Trim())
                    .Where(l => l.Length >= 3)
                    .ToList();
                bool allFound = true;
                foreach (var l in lines)
                {
                    if (span.IndexOf(Encoding.Unicode.GetBytes(l)) < 0)
                    {
                        allFound = false;
                        break;
                    }
                }
                if (allFound && lines.Count > 0)
                {
                    continue;
                }
            }
            return false;
        }
        return true;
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
        var candidates = new List<ImportUpdateCandidate>(updates.Count);
        var byNamespaceKey = new Dictionary<string, ImportUpdateCandidate>(StringComparer.Ordinal);
        var byKey = new Dictionary<string, ImportUpdateCandidate>(StringComparer.Ordinal);
        var bySource = new Dictionary<string, ImportUpdateCandidate>(StringComparer.Ordinal);
        var byNormSource = new Dictionary<string, ImportUpdateCandidate>(StringComparer.Ordinal);
        foreach (var item in updates)
        {
            if (string.IsNullOrWhiteSpace(item.TranslatedText)) continue;
            string ns = string.IsNullOrWhiteSpace(item.Namespace) ? "Default" : item.Namespace.Trim();
            string trimmedKey = item.Key?.Trim() ?? string.Empty;
            string strippedKey = string.IsNullOrEmpty(trimmedKey) ? string.Empty : StripHelperKeyPrefix(trimmedKey);
            string trimmedSrc = item.SourceText?.Trim() ?? string.Empty;
            string normSrc = NormalizeWhitespaceForMatch(trimmedSrc);
            var cand = new ImportUpdateCandidate
            {
                Id = item.Id?.Trim() ?? string.Empty,
                Namespace = ns,
                Key = trimmedKey,
                StrippedKey = strippedKey,
                SourceText = trimmedSrc,
                NormalizedSource = normSrc,
                TranslatedText = item.TranslatedText,
            };
            candidates.Add(cand);

            if (!string.IsNullOrWhiteSpace(trimmedKey))
            {
                byNamespaceKey[$"{ns}\0{trimmedKey}"] = cand;
                byKey[trimmedKey] = cand;
                if (!string.IsNullOrWhiteSpace(strippedKey) && strippedKey != trimmedKey)
                {
                    byNamespaceKey.TryAdd($"{ns}\0{strippedKey}", cand);
                    byKey.TryAdd(strippedKey, cand);
                }
            }
            if (!string.IsNullOrWhiteSpace(trimmedSrc)) bySource.TryAdd(trimmedSrc, cand);
            if (!string.IsNullOrWhiteSpace(normSrc)) byNormSource.TryAdd(normSrc, cand);
        }

        var (asset, _, err) = TryLoadUAsset(uassetPath);
        if (asset is null) return WriteError(err ?? "Unable to load .uasset");

        string fileNs = Path.GetFileNameWithoutExtension(uassetPath);
        int propertyUpdatedCount = 0;
        int kismetUpdatedCount = 0;
        int binaryFallbackUpdatedCount = 0;
        var appliedReplacements = new List<string>();
        var visitedKismet = new HashSet<object>(ReferenceEqualityComparer.Instance);
        int kismetIdx = 0;

        foreach (var export in asset.Exports)
        {
            string? objName = export.ObjectName?.ToString();
            if (export is StringTableExport st && st.Table != null)
            {
                string tableNs = st.Table.TableNamespace?.Value ?? fileNs;
                var keys = st.Table.Keys.ToList();
                foreach (var k in keys)
                {
                    string keyStr = k?.Value ?? k?.ToString() ?? string.Empty;
                    string srcStr = st.Table[k!]?.Value ?? st.Table[k!]?.ToString() ?? string.Empty;
                    if (TryResolveCandidate(tableNs, new[] { keyStr }, srcStr, byNamespaceKey, byKey, bySource, byNormSource, out var matched) && matched is not null)
                    {
                        st.Table[k!] = MakeUeString(matched.TranslatedText);
                        appliedReplacements.Add(matched.TranslatedText);
                        propertyUpdatedCount++;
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
                        propertyUpdatedCount += UpdateProperties(col, fileNs, rowKey, byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements);
                    }
                }
            }
            else if (export is NormalExport norm)
            {
                if (norm.Data != null)
                {
                    string exportPrefix = objName ?? string.Empty;
                    foreach (var prop in norm.Data)
                    {
                        propertyUpdatedCount += UpdateProperties(prop, fileNs, exportPrefix, byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements);
                    }
                }

                // Patch Blueprint Kismet bytecode (FunctionExport.ScriptBytecode EX_TextConst literals)
                object? bytecode = TryReadMemberObject(export, "ScriptBytecode");
                if (bytecode != null)
                {
                    string funcPrefix = objName ?? "Function";
                    kismetUpdatedCount += UpdateKismetNodeForTextConsts(bytecode, fileNs, funcPrefix, visitedKismet, ref kismetIdx, byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements, 0);
                }

                // Patch binary-fallback cooked FText::Base records inside unparsed NormalExport.Extras when needed
                if (norm.Extras != null && norm.Extras.Length >= 20 && candidates.Any(c => !c.Matched))
                {
                    var (patchedExtras, extraUpdated) = PatchBinaryFallbackFTextInBuffer(norm.Extras, fileNs, byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements);
                    if (extraUpdated > 0)
                    {
                        norm.Extras = patchedExtras;
                        binaryFallbackUpdatedCount += extraUpdated;
                    }
                }
            }
            else
            {
                object? bytecode = TryReadMemberObject(export, "ScriptBytecode");
                if (bytecode != null)
                {
                    string funcPrefix = objName ?? "Function";
                    kismetUpdatedCount += UpdateKismetNodeForTextConsts(bytecode, fileNs, funcPrefix, visitedKismet, ref kismetIdx, byNamespaceKey, byKey, bySource, byNormSource, appliedReplacements, 0);
                }
            }
        }

        int updatedCount = propertyUpdatedCount + kismetUpdatedCount + binaryFallbackUpdatedCount;
        string? outDir = Path.GetDirectoryName(outputPath);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);
        asset.Write(outputPath);

        string srcUbulk = Path.ChangeExtension(uassetPath, ".ubulk");
        string dstUbulk = Path.ChangeExtension(outputPath, ".ubulk");
        if (File.Exists(srcUbulk) && !File.Exists(dstUbulk))
        {
            File.Copy(srcUbulk, dstUbulk, overwrite: true);
        }

        var (reloaded, _, reloadErr) = TryLoadUAsset(outputPath);
        if (reloaded is null)
        {
            return WriteError($"Post-import .uasset validation failed: {reloadErr}");
        }

        string companionUexp = Path.ChangeExtension(outputPath, ".uexp");
        string srcUexp = Path.ChangeExtension(uassetPath, ".uexp");
        if (File.Exists(srcUexp) && !File.Exists(companionUexp))
        {
            return WriteError("Post-import validation failed: source .uasset had .uexp companion but output .uexp was not emitted.");
        }

        byte[] targetBytes = File.Exists(companionUexp) ? File.ReadAllBytes(companionUexp) : File.ReadAllBytes(outputPath);
        bool unicodePayloadVerified = VerifyAppliedUnicodePayloads(targetBytes, appliedReplacements);

        return WriteJson(new
        {
            ok = true,
            updatedCount,
            propertyUpdatedCount,
            kismetUpdatedCount,
            binaryFallbackUpdatedCount,
            matchedEntryIds = candidates.Where(c => c.Matched && !string.IsNullOrEmpty(c.Id)).Select(c => c.Id).ToArray(),
            unmatchedKeys = candidates.Where(c => !c.Matched).Select(c => c.Key).Take(50).ToArray(),
            outputPath,
            uexpPath = File.Exists(companionUexp) ? companionUexp : null,
            validated = true,
            unicodePayloadVerified,
            hasCompanionUexp = File.Exists(companionUexp),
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
            while (p.StartsWith("../", StringComparison.Ordinal)) p = p[3..];
            p = p.TrimStart('/');
            // Skip heavy non-text binary assets and Engine/ assets unless fonts/localization
            bool isEngine = p.StartsWith("engine/") || p.Contains("/engine/content/") || p.Contains("/engine/plugins/");
            if (isEngine && !p.Contains("/localization/") && !p.Contains("/fonts/") && !p.Contains("/font/"))
            {
                return false;
            }
            if (p.Contains("/textures/") || p.Contains("/materials/") || p.Contains("/materialinstances/")
                || p.Contains("/meshes/") || p.Contains("/staticmeshes/") || p.Contains("/skeletalmeshes/")
                || p.Contains("/animations/") || p.Contains("/animsequences/") || p.Contains("/montages/")
                || p.Contains("/sounds/") || p.Contains("/soundwaves/") || p.Contains("/soundcues/")
                || p.Contains("/vfx/") || p.Contains("/particles/") || p.Contains("/niagara/")
                || p.Contains("/shaders/") || p.Contains("/movies/") || p.Contains("/videos/"))
            {
                return false;
            }
            string fileName = Path.GetFileName(p);
            bool inTextBearingFolder = p.Contains("/blueprints/") || p.StartsWith("blueprints/")
                || p.Contains("/bp/") || p.StartsWith("bp/")
                || p.Contains("/widgets/") || p.Contains("/umg/") || p.Contains("/hud/")
                || p.Contains("/menus/") || p.Contains("/ui/") || p.Contains("/5_ui/")
                || p.Contains("/story/") || p.Contains("/narrative/") || p.Contains("/notes/")
                || p.Contains("/diary/") || p.Contains("/journal/") || p.Contains("/dialogue/")
                || p.Contains("/subtitles/") || p.Contains("/localization/") || p.Contains("/data/");

            if (fileName.StartsWith("tex_") || fileName.StartsWith("mat_") || fileName.StartsWith("mi_")
                || fileName.StartsWith("sm_") || fileName.StartsWith("sk_") || fileName.StartsWith("mesh_")
                || fileName.StartsWith("anim_") || fileName.StartsWith("am_") || fileName.StartsWith("sfx_")
                || fileName.StartsWith("snd_") || fileName.StartsWith("wav_") || fileName.StartsWith("cue_")
                || fileName.StartsWith("vfx_") || fileName.StartsWith("ns_") || fileName.StartsWith("ps_"))
            {
                return false;
            }
            // Only apply ambiguous single-letter asset prefixes outside Blueprint/UI/Story/Data folders
            if (!inTextBearingFolder && (fileName.StartsWith("t_") || fileName.StartsWith("m_")
                || fileName.StartsWith("a_") || fileName.StartsWith("s_") || fileName.StartsWith("p_")))
            {
                return false;
            }

            return p.Contains("/localization/")
                || p.Contains("/fonts/")
                || p.Contains("/font/")
                || p.Contains("/5_ui/")
                || p.Contains("/2_gameplay/")
                || p.Contains("/blueprints/")
                || p.Contains("/bp/")
                || p.Contains("/widgets/")
                || p.Contains("/umg/")
                || p.Contains("/hud/")
                || p.Contains("/menus/")
                || p.Contains("/ui/")
                || p.Contains("/story/")
                || p.Contains("/narrative/")
                || p.Contains("/notes/")
                || p.Contains("/diary/")
                || p.Contains("/items/")
                || p.Contains("/interact")
                || p.Contains("/data/")
                || p.Contains("/levels/")
                || p.Contains("/maps/")
                || p.Contains("stringtable")
                || p.Contains("st_")
                || p.Contains("datatable")
                || p.Contains("dt_")
                || p.Contains("wbp_")
                || p.Contains("bp_")
                || p.Contains("da_")
                || p.Contains("dialogue")
                || p.Contains("voiceline")
                || p.Contains("voice_line")
                || p.Contains("audioline")
                || p.Contains("audio_line")
                || p.Contains("subtit")
                || p.Contains("fontface")
                || p.Contains("compositefont")
                || p.Contains("typeface");
        }
        return false;
    }

    private static DefaultFileProvider? MountProvider(string sourceDir, string? aesHex)
    {
        var ordered = LastSucceededCueVersion.HasValue
            ? new[] { LastSucceededCueVersion.Value }.Concat(CandidateCueVersions.Where(v => v != LastSucceededCueVersion.Value))
            : CandidateCueVersions.AsEnumerable();

        foreach (var eGame in ordered)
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
                    LastSucceededCueVersion = eGame;
                    return p;
                }
                p.Dispose();
                // If Initialize() found zero VFS files regardless of version, do not burn 18x retries
                if (!Directory.EnumerateFiles(sourceDir, "*.utoc", SearchOption.AllDirectories).Any())
                {
                    return null;
                }
            }
            catch
            {
                // try next UE version profile
            }
        }
        return null;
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

        var provider = MountProvider(sourceDir, aesHex);
        if (provider is null)
        {
            return WriteError("No readable Unreal Engine packages could be mounted with CUE4Parse.");
        }

        using (provider)
        {
            var extractedFiles = new List<string>();
            string normalizedRoot = Path.GetFullPath(outputDir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;

            foreach (var file in provider.Files.Values)
            {
                string fileKey = file.Path;
                if (!IsLocalizationRelevantVirtualPath(fileKey)) continue;
                string rel = fileKey.TrimStart('/', '\\').Replace('/', Path.DirectorySeparatorChar);
                string target = Path.GetFullPath(Path.Combine(outputDir, rel));
                if (!target.StartsWith(normalizedRoot, StringComparison.OrdinalIgnoreCase)) continue;

                byte[]? bytes = file.SafeRead();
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

    private static (byte[]? SfntBytes, string? FormatExt, string? SourceUsed) ExtractSfntFromRawBytes(byte[] raw, string sourceLabel)
    {
        int sfntOffset = FindSfntHeaderOffset(raw);
        if (sfntOffset < 0) return (null, null, null);

        int numTables = (raw[sfntOffset + 4] << 8) | raw[sfntOffset + 5];
        if (numTables <= 0 || numTables > 128 || sfntOffset + 12 + numTables * 16 > raw.Length)
        {
            return (null, null, null);
        }

        int maxEnd = sfntOffset + 12 + numTables * 16;
        bool hasCmap = false;
        for (int i = 0; i < numTables; i++)
        {
            int rec = sfntOffset + 12 + i * 16;
            string tag = Encoding.ASCII.GetString(raw, rec, 4);
            if (tag == "cmap") hasCmap = true;
            uint offset = (uint)((raw[rec + 8] << 24) | (raw[rec + 9] << 16) | (raw[rec + 10] << 8) | raw[rec + 11]);
            uint len = (uint)((raw[rec + 12] << 24) | (raw[rec + 13] << 16) | (raw[rec + 14] << 8) | raw[rec + 15]);
            long tableEnd = sfntOffset + (long)offset + (long)len;
            if (tableEnd > maxEnd && tableEnd <= raw.Length)
            {
                maxEnd = (int)tableEnd;
            }
        }

        int fontLen = Math.Max(0, maxEnd - sfntOffset);
        if (fontLen < 128 || !hasCmap) return (null, null, null);

        byte[] slice = new byte[fontLen];
        Buffer.BlockCopy(raw, sfntOffset, slice, 0, fontLen);
        bool isOtf = raw[sfntOffset] == (byte)'O' && raw[sfntOffset + 1] == (byte)'T' && raw[sfntOffset + 2] == (byte)'T' && raw[sfntOffset + 3] == (byte)'O';
        return (slice, isOtf ? ".otf" : ".ttf", sourceLabel);
    }

    private static int RunExtractFont(string[] args)
    {
        if (args.Length < 2) return WriteError("Usage: extract-font <ufontOrUassetPath> <outputFontPath>");
        string inputPath = Path.GetFullPath(args[0]);
        string outputPath = Path.GetFullPath(args[1]);
        if (!File.Exists(inputPath)) return WriteError($"Font file not found: {inputPath}");

        var candidateFiles = new List<string> { inputPath };
        if (inputPath.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase))
        {
            string noExt = Path.Combine(Path.GetDirectoryName(inputPath) ?? ".", Path.GetFileNameWithoutExtension(inputPath));
            foreach (string comp in FindCompanionFiles(noExt))
            {
                if (!candidateFiles.Contains(comp, StringComparer.OrdinalIgnoreCase))
                {
                    candidateFiles.Add(comp);
                }
            }
        }

        byte[]? sfntSlice = null;
        string? usedFile = null;
        foreach (string cand in candidateFiles)
        {
            byte[] raw = File.ReadAllBytes(cand);
            var (slice, _, src) = ExtractSfntFromRawBytes(raw, cand);
            if (slice != null)
            {
                sfntSlice = slice;
                usedFile = src;
                break;
            }
        }

        if (sfntSlice is null)
        {
            return WriteError("No embedded TrueType/OpenType (SFNT with cmap) payload detected in container or companions.");
        }

        string? outDir = Path.GetDirectoryName(outputPath);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);
        File.WriteAllBytes(outputPath, sfntSlice);

        return WriteJson(new
        {
            ok = true,
            outputPath,
            sourceFile = usedFile,
            sizeBytes = sfntSlice.Length,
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
        var (slice, _, _) = ExtractSfntFromRawBytes(buf, "mem");
        return slice != null;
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

    private static bool IsNonUiBinaryAssetName(string lowerPath)
    {
        string file = Path.GetFileNameWithoutExtension(lowerPath);
        return file.StartsWith("t_")
            || file.StartsWith("m_")
            || file.StartsWith("mi_")
            || file.StartsWith("sm_")
            || file.StartsWith("sk_")
            || file.StartsWith("a_")
            || file.StartsWith("am_")
            || file.StartsWith("s_")
            || file.StartsWith("sfx_")
            || file.StartsWith("cue_")
            || file.StartsWith("vfx_")
            || file.StartsWith("ns_")
            || lowerPath.Contains("/textures/")
            || lowerPath.Contains("/materials/")
            || lowerPath.Contains("/meshes/")
            || lowerPath.Contains("/animations/");
    }

    private static bool IsUiWidgetCandidatePath(string lowerPath)
    {
        if (IsNonUiBinaryAssetName(lowerPath)) return false;
        return lowerPath.Contains("/ui/")
            || lowerPath.Contains("_ui/")
            || lowerPath.Contains("5_ui/")
            || lowerPath.Contains("/hud/")
            || lowerPath.Contains("/menu")
            || lowerPath.Contains("widget")
            || lowerPath.Contains("wbp_")
            || lowerPath.Contains("w_")
            || lowerPath.Contains("subtitle")
            || lowerPath.Contains("defaultsubtitlewidget")
            || lowerPath.Contains("subtitleassetuserdata")
            || lowerPath.Contains("caption")
            || lowerPath.Contains("dialogue")
            || lowerPath.Contains("setting")
            || lowerPath.Contains("option")
            || lowerPath.Contains("pause")
            || lowerPath.Contains("inventory")
            || lowerPath.Contains("modal")
            || lowerPath.Contains("popup")
            || lowerPath.Contains("loading")
            || lowerPath.Contains("commonui")
            || lowerPath.Contains("textstyle")
            || lowerPath.Contains("notif")
            || lowerPath.Contains("credit");
    }

    private static bool ContainsAssetTokenBoundary(string haystack, string token)
    {
        if (string.IsNullOrEmpty(haystack) || string.IsNullOrEmpty(token) || token.Length < 3) return false;
        int start = 0;
        while (start <= haystack.Length - token.Length)
        {
            int idx = haystack.IndexOf(token, start, StringComparison.OrdinalIgnoreCase);
            if (idx < 0) return false;
            bool leftOk = idx == 0 || !IsIdentChar(haystack[idx - 1]);
            int endIdx = idx + token.Length;
            bool rightOk = endIdx >= haystack.Length || !IsIdentChar(haystack[endIdx]);
            if (leftOk && rightOk) return true;
            start = idx + 1;
        }
        return false;
    }

    private static bool IsIdentChar(char c)
    {
        return char.IsLetterOrDigit(c) || c == '_';
    }

    private static string NormalizeVirtualPackagePath(string path)
    {
        string p = (path ?? string.Empty).Trim().Replace('\\', '/').TrimStart('/');
        string[] exts = { ".uasset", ".uexp", ".ubulk", ".ufont", ".ttf", ".otf" };
        foreach (string ext in exts)
        {
            if (p.EndsWith(ext, StringComparison.OrdinalIgnoreCase))
            {
                p = p[..^ext.Length];
                break;
            }
        }
        int dotIdx = p.LastIndexOf('.');
        int slashIdx = p.LastIndexOf('/');
        if (dotIdx > slashIdx && slashIdx >= 0)
        {
            p = p[..dotIdx];
        }
        return p.ToLowerInvariant();
    }

    private static void InspectUFontProperties(
        UAsset asset,
        PropertyData prop,
        ref bool isOfflineAtlas,
        List<string> compositeSubFaces,
        List<string> extraHints,
        List<string> objectRefNames
    )
    {
        string propName = prop.Name?.ToString() ?? string.Empty;

        if (prop is EnumPropertyData enumProp)
        {
            string val = enumProp.Value?.ToString() ?? string.Empty;
            if (propName.Contains("FontCacheType", StringComparison.OrdinalIgnoreCase)
                && val.Contains("Offline", StringComparison.OrdinalIgnoreCase))
            {
                isOfflineAtlas = true;
            }
        }
        else if (prop is BytePropertyData byteProp)
        {
            string val = byteProp.ToString() ?? string.Empty;
            if (propName.Contains("FontCacheType", StringComparison.OrdinalIgnoreCase)
                && val.Contains("Offline", StringComparison.OrdinalIgnoreCase))
            {
                isOfflineAtlas = true;
            }
        }
        else if (prop is StrPropertyData strProp && strProp.Value?.Value is string sVal && !string.IsNullOrWhiteSpace(sVal))
        {
            if (propName.Contains("Filename", StringComparison.OrdinalIgnoreCase) || propName.Contains("FontName", StringComparison.OrdinalIgnoreCase))
            {
                compositeSubFaces.Add($"{propName}:{sVal}");
            }
        }
        else if (prop is NamePropertyData nameProp)
        {
            string? nVal = nameProp.Value?.ToString();
            if (!string.IsNullOrWhiteSpace(nVal)
                && (propName.Contains("Name", StringComparison.OrdinalIgnoreCase) || propName.Contains("Typeface", StringComparison.OrdinalIgnoreCase)))
            {
                extraHints.Add(nVal);
            }
        }
        else if (prop is ObjectPropertyData objProp && objProp.Value != null && objProp.Value.Index != 0)
        {
            int idx = objProp.Value.Index;
            if (idx < 0)
            {
                int impIdx = -idx - 1;
                if (impIdx >= 0 && impIdx < asset.Imports.Count)
                {
                    var imp = asset.Imports[impIdx];
                    string objName = imp.ObjectName?.ToString() ?? string.Empty;
                    string clsName = imp.ClassName?.ToString() ?? string.Empty;
                    if (!string.IsNullOrWhiteSpace(objName) && !objName.StartsWith("/Script/", StringComparison.OrdinalIgnoreCase))
                    {
                        objectRefNames.Add(objName);
                        if (propName.Contains("Font", StringComparison.OrdinalIgnoreCase)
                            || clsName.Contains("Font", StringComparison.OrdinalIgnoreCase))
                        {
                            compositeSubFaces.Add(objName);
                        }
                    }
                }
            }
            else
            {
                int expIdx = idx - 1;
                if (expIdx >= 0 && expIdx < asset.Exports.Count)
                {
                    var expObj = asset.Exports[expIdx];
                    string objName = expObj.ObjectName?.ToString() ?? string.Empty;
                    string clsName = expObj.GetExportClassType()?.ToString() ?? string.Empty;
                    if (!string.IsNullOrWhiteSpace(objName) && clsName.Contains("Font", StringComparison.OrdinalIgnoreCase))
                    {
                        objectRefNames.Add(objName);
                        compositeSubFaces.Add(objName);
                    }
                }
            }
        }
        else if (prop is StructPropertyData structProp && structProp.Value != null)
        {
            foreach (var child in structProp.Value)
            {
                InspectUFontProperties(asset, child, ref isOfflineAtlas, compositeSubFaces, extraHints, objectRefNames);
            }
        }
        else if (prop is ArrayPropertyData arrProp && arrProp.Value != null)
        {
            foreach (var item in arrProp.Value)
            {
                InspectUFontProperties(asset, item, ref isOfflineAtlas, compositeSubFaces, extraHints, objectRefNames);
            }
        }
    }

    private static DiscoveredFontDto? InspectLoadedFontUAsset(
        UAsset asset,
        EngineVersion? ver,
        string relPath,
        string rootDir,
        string fullOrVirtualPath,
        string? previewOutDir,
        Func<string, byte[]?> readCompanionBytes
    )
    {
        var matchedClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        bool hasFontAtlasTexture = false;
        bool isOfflineAtlas = false;
        var importDeps = new List<string>();
        var subFaces = new List<string>();
        var hints = new List<string>();
        var objectRefs = new List<string>();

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

            if (export is NormalExport norm && norm.Data != null)
            {
                foreach (var prop in norm.Data)
                {
                    InspectUFontProperties(asset, prop, ref isOfflineAtlas, subFaces, hints, objectRefs);
                }
            }
        }

        if (matchedClasses.Count == 0 && !hasFontAtlasTexture) return null;

        foreach (var imp in asset.Imports)
        {
            string cls = imp.ClassName?.ToString() ?? string.Empty;
            string obj = imp.ObjectName?.ToString() ?? string.Empty;
            if (IsFontClassName(cls) || obj.Contains("font", StringComparison.OrdinalIgnoreCase))
            {
                importDeps.Add($"{cls}:{obj}");
            }
        }

        bool hasOfflineBitmapProps = false;
        foreach (var export in asset.Exports)
        {
            if (export is NormalExport norm && norm.Data != null)
            {
                foreach (var prop in norm.Data)
                {
                    string pn = prop.Name?.ToString() ?? string.Empty;
                    if (string.Equals(pn, "Characters", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(pn, "Textures", StringComparison.OrdinalIgnoreCase))
                    {
                        hasOfflineBitmapProps = true;
                    }
                }
            }
        }

        // Never falsely mark a FontFace or runtime CompositeFont as an offline bitmap atlas
        // solely because a Texture2D in the same package contains "font" or "atlas" in its name.
        bool hasFontFaceOrComposite = matchedClasses.Any(c =>
            c.Contains("FontFace", StringComparison.OrdinalIgnoreCase)
            || c.Contains("CompositeFont", StringComparison.OrdinalIgnoreCase));
        if (hasFontFaceOrComposite)
        {
            isOfflineAtlas = false;
        }
        else if (!isOfflineAtlas && hasFontAtlasTexture && matchedClasses.Contains("Font") && hasOfflineBitmapProps)
        {
            bool hasFaceImport = importDeps.Any(d => d.Contains("FontFace", StringComparison.OrdinalIgnoreCase));
            if (!hasFaceImport)
            {
                isOfflineAtlas = true;
            }
        }

        string noExtRel = relPath.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase)
            ? relPath[..^7]
            : relPath;
        string[] candidateExts = { ".ufont", ".ttf", ".otf", ".uexp", ".ubulk" };
        var companions = new List<string>();
        byte[]? extractedSfnt = null;
        string? previewExt = null;

        foreach (string ext in candidateExts)
        {
            string compRel = noExtRel + ext;
            byte[]? compBytes = readCompanionBytes(compRel);
            if (compBytes != null && compBytes.Length > 0)
            {
                companions.Add(compRel);
                if (extractedSfnt == null)
                {
                    var (slice, extFound, _) = ExtractSfntFromRawBytes(compBytes, compRel);
                    if (slice != null)
                    {
                        extractedSfnt = slice;
                        previewExt = extFound;
                    }
                }
            }
        }

        // Also check the .uasset itself just in case
        byte[]? selfBytes = readCompanionBytes(relPath);
        if (extractedSfnt == null && selfBytes != null)
        {
            var (slice, extFound, _) = ExtractSfntFromRawBytes(selfBytes, relPath);
            if (slice != null)
            {
                extractedSfnt = slice;
                previewExt = extFound;
            }
        }

        string? extractedPreviewPath = null;
        if (extractedSfnt != null && !string.IsNullOrEmpty(previewOutDir))
        {
            Directory.CreateDirectory(previewOutDir);
            string safeName = string.Join("_", Path.GetFileNameWithoutExtension(relPath).Split(Path.GetInvalidFileNameChars()));
            string hash8 = ComputeSha256Hex(Encoding.UTF8.GetBytes(relPath))[..8];
            extractedPreviewPath = Path.Combine(previewOutDir, $"{safeName}_{hash8}{previewExt ?? ".ttf"}");
            File.WriteAllBytes(extractedPreviewPath, extractedSfnt);
        }

        string unrealClass = matchedClasses.Any(c => c.Contains("CompositeFont", StringComparison.OrdinalIgnoreCase))
            ? "CompositeFont"
            : matchedClasses.Any(c => c.Contains("FontFace", StringComparison.OrdinalIgnoreCase))
                ? "FontFace"
                : matchedClasses.Any(c => string.Equals(c, "Font", StringComparison.OrdinalIgnoreCase))
                    ? "UFont"
                    : matchedClasses.Any(c => c.Contains("Font", StringComparison.OrdinalIgnoreCase))
                        ? "UFont"
                        : "Texture2D";

        bool isRuntimeComposite = !isOfflineAtlas
            && (unrealClass == "CompositeFont"
                || (unrealClass == "UFont" && !matchedClasses.Any(c => c.Contains("FontFace", StringComparison.OrdinalIgnoreCase)) && !companions.Any(c => c.EndsWith(".ufont", StringComparison.OrdinalIgnoreCase))));

        string storageKind = isOfflineAtlas
            ? "offline_atlas"
            : isRuntimeComposite
                ? "composite_font"
                : companions.Any(c => c.EndsWith(".ufont", StringComparison.OrdinalIgnoreCase))
                    ? "ufont_container"
                    : "embedded_fontface";

        bool isEngine = relPath.StartsWith("Engine/", StringComparison.OrdinalIgnoreCase)
            || relPath.Contains("/Engine/", StringComparison.OrdinalIgnoreCase);

        long sizeBytes = selfBytes?.LongLength ?? 0;
        string? srcHash = extractedSfnt != null
            ? ComputeSha256Hex(extractedSfnt)
            : selfBytes != null
                ? ComputeSha256Hex(selfBytes)
                : null;

        return new DiscoveredFontDto(
            Path: relPath,
            AssetName: Path.GetFileNameWithoutExtension(relPath),
            Kind: matchedClasses.Count > 0 ? "ue_font_asset" : "font_atlas_texture",
            UnrealClass: unrealClass,
            StorageKind: storageKind,
            AssetCategory: isEngine ? "engine" : "game",
            UeVersion: ver?.ToString(),
            ExportClasses: matchedClasses.OrderBy(c => c).ToArray(),
            HasFontAtlasTexture: hasFontAtlasTexture,
            IsOfflineAtlas: isOfflineAtlas,
            Companions: companions.ToArray(),
            Dependencies: importDeps.Distinct().Take(30).ToArray(),
            ReferencedByAssets: Array.Empty<string>(),
            CompositeSubFaces: subFaces.Concat(hints).Distinct().Take(16).ToArray(),
            SizeBytes: sizeBytes,
            Extracted: extractedSfnt != null,
            ExtractedPreviewPath: extractedPreviewPath,
            SourceHash: srcHash,
            Warning: isOfflineAtlas
                ? "Offline pre-rendered bitmap font atlas detected (no runtime TTF/OTF vector glyphs)."
                : null
        );
    }

    private static int RunInspectFonts(string[] args)
    {
        if (args.Length < 1) return WriteError("Usage: inspect-fonts <directory> [--extract-dir <dir>]");
        string targetDir = Path.GetFullPath(args[0]);
        if (!Directory.Exists(targetDir)) return WriteError($"Directory not found: {targetDir}");

        string? extractDir = null;
        for (int i = 1; i < args.Length - 1; i++)
        {
            if (args[i] == "--extract-dir") extractDir = Path.GetFullPath(args[i + 1]);
        }

        var results = new List<DiscoveredFontDto>();
        var uassets = Directory.GetFiles(targetDir, "*.uasset", SearchOption.AllDirectories);
        var ufonts = Directory.GetFiles(targetDir, "*.ufont", SearchOption.AllDirectories);
        var rawFonts = Directory.GetFiles(targetDir, "*.*", SearchOption.AllDirectories)
            .Where(p => p.EndsWith(".ttf", StringComparison.OrdinalIgnoreCase) || p.EndsWith(".otf", StringComparison.OrdinalIgnoreCase))
            .ToArray();

        var referenceMap = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);

        foreach (string path in uassets)
        {
            string relPath = Path.GetRelativePath(targetDir, path).Replace('\\', '/');
            var (asset, ver, _) = TryLoadUAsset(path);
            if (asset is null) continue;

            // Record widget/UI/menu/settings/subtitle import references to font assets
            bool isUiCandidate = IsUiWidgetCandidatePath(relPath.ToLowerInvariant());

            if (isUiCandidate)
            {
                foreach (var imp in asset.Imports)
                {
                    string obj = imp.ObjectName?.ToString() ?? string.Empty;
                    string cls = imp.ClassName?.ToString() ?? string.Empty;
                    if (IsFontClassName(cls) || obj.Contains("font", StringComparison.OrdinalIgnoreCase))
                    {
                        if (!referenceMap.TryGetValue(obj, out var refs))
                        {
                            refs = new List<string>();
                            referenceMap[obj] = refs;
                        }
                        if (!refs.Contains(relPath, StringComparer.OrdinalIgnoreCase)) refs.Add(relPath);
                    }
                }
            }

            var dto = InspectLoadedFontUAsset(
                asset,
                ver,
                relPath,
                targetDir,
                path,
                extractDir,
                compRel =>
                {
                    string full = Path.Combine(targetDir, compRel.Replace('/', Path.DirectorySeparatorChar));
                    return File.Exists(full) ? File.ReadAllBytes(full) : null;
                }
            );
            if (dto != null) results.Add(dto);
        }

        var coveredUfontPaths = new HashSet<string>(
            results.SelectMany(r => r.Companions).Where(c => c.EndsWith(".ufont", StringComparison.OrdinalIgnoreCase)),
            StringComparer.OrdinalIgnoreCase
        );

        foreach (string uf in ufonts)
        {
            string rel = Path.GetRelativePath(targetDir, uf).Replace('\\', '/');
            if (coveredUfontPaths.Contains(rel)) continue;

            byte[] bytes = File.ReadAllBytes(uf);
            var (slice, extFound, _) = ExtractSfntFromRawBytes(bytes, rel);
            string? previewPath = null;
            if (slice != null && !string.IsNullOrEmpty(extractDir))
            {
                Directory.CreateDirectory(extractDir);
                string hash8 = ComputeSha256Hex(Encoding.UTF8.GetBytes(rel))[..8];
                previewPath = Path.Combine(extractDir, $"{Path.GetFileNameWithoutExtension(uf)}_{hash8}{extFound ?? ".ttf"}");
                File.WriteAllBytes(previewPath, slice);
            }

            string noExt = Path.Combine(Path.GetDirectoryName(uf) ?? targetDir, Path.GetFileNameWithoutExtension(uf));
            bool isEngine = rel.StartsWith("Engine/", StringComparison.OrdinalIgnoreCase) || rel.Contains("/Engine/", StringComparison.OrdinalIgnoreCase);

            results.Add(new DiscoveredFontDto(
                Path: rel,
                AssetName: Path.GetFileNameWithoutExtension(rel),
                Kind: "ufont_container",
                UnrealClass: "FontFace",
                StorageKind: "ufont_container",
                AssetCategory: isEngine ? "engine" : "game",
                UeVersion: null,
                ExportClasses: new[] { "FontFace" },
                HasFontAtlasTexture: false,
                IsOfflineAtlas: false,
                Companions: FindCompanionFiles(noExt).Select(c => Path.GetRelativePath(targetDir, c).Replace('\\', '/')).ToArray(),
                Dependencies: Array.Empty<string>(),
                ReferencedByAssets: Array.Empty<string>(),
                CompositeSubFaces: Array.Empty<string>(),
                SizeBytes: bytes.LongLength,
                Extracted: slice != null,
                ExtractedPreviewPath: previewPath,
                SourceHash: ComputeSha256Hex(slice ?? bytes),
                Warning: slice == null ? "Could not locate valid SFNT payload inside .ufont file." : null
            ));
        }

        foreach (string rf in rawFonts)
        {
            string rel = Path.GetRelativePath(targetDir, rf).Replace('\\', '/');
            byte[] bytes = File.ReadAllBytes(rf);
            bool validSfnt = HasValidSfntPayload(bytes);
            bool isEngine = rel.StartsWith("Engine/", StringComparison.OrdinalIgnoreCase) || rel.Contains("/Engine/", StringComparison.OrdinalIgnoreCase);
            results.Add(new DiscoveredFontDto(
                Path: rel,
                AssetName: Path.GetFileNameWithoutExtension(rel),
                Kind: "sfnt_font",
                UnrealClass: "SFNT",
                StorageKind: "standalone_sfnt",
                AssetCategory: isEngine ? "engine" : "game",
                UeVersion: null,
                ExportClasses: Array.Empty<string>(),
                HasFontAtlasTexture: false,
                IsOfflineAtlas: false,
                Companions: new[] { rel },
                Dependencies: Array.Empty<string>(),
                ReferencedByAssets: Array.Empty<string>(),
                CompositeSubFaces: Array.Empty<string>(),
                SizeBytes: bytes.LongLength,
                Extracted: validSfnt,
                ExtractedPreviewPath: rf,
                SourceHash: ComputeSha256Hex(bytes),
                Warning: validSfnt ? null : "SFNT header or cmap table invalid."
            ));
        }

        // Attach UI references
        var enriched = results.Select(r =>
        {
            if (referenceMap.TryGetValue(r.AssetName, out var refs) && refs.Count > 0)
            {
                return r with { ReferencedByAssets = refs.Take(20).ToArray() };
            }
            return r;
        }).ToList();

        return WriteJson(new
        {
            ok = true,
            directory = targetDir,
            fontAssetCount = enriched.Count,
            fonts = enriched,
        });
    }

    private static int RunScanArchiveFonts(string[] args)
    {
        if (args.Length < 2) return WriteError("Usage: scan-archive-fonts <gameOrPaksDir> <outputJsonPath> [--aes <hex>] [--extract-dir <dir>]");
        string sourceDir = Path.GetFullPath(args[0]);
        string outputJson = Path.GetFullPath(args[1]);
        string? aesHex = null;
        string? extractDir = null;

        for (int i = 2; i < args.Length - 1; i++)
        {
            if (args[i] == "--aes") aesHex = args[i + 1];
            else if (args[i] == "--extract-dir") extractDir = Path.GetFullPath(args[i + 1]);
        }

        if (!Directory.Exists(sourceDir)) return WriteError($"Source directory not found: {sourceDir}");

        var warnings = new List<string>();
        var results = new List<DiscoveredFontDto>();
        var referenceMap = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
        int mountedFiles = 0;
        int extractedPreviewsCount = 0;

        var provider = MountProvider(sourceDir, aesHex);
        if (provider is null)
        {
            return WriteError("No Unreal Engine archives (.pak/.utoc) could be mounted via CUE4Parse.");
        }

        string tempInspectRoot = Path.Combine(Path.GetTempPath(), "QartuGame_FontScan_" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(tempInspectRoot);

        try
        {
            using (provider)
            {
                mountedFiles = provider.Files.Count;
                var fontAssets = new Dictionary<string, DiscoveredFontDto>(StringComparer.OrdinalIgnoreCase);
                var pairedUfontToParent = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                var ufontBasePaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

                foreach (var file in provider.Files.Values)
                {
                    if (!file.Name.EndsWith(".ufont", StringComparison.OrdinalIgnoreCase)) continue;
                    string vPath = file.Path.TrimStart('/', '\\').Replace('\\', '/');
                    ufontBasePaths.Add(vPath.ToLowerInvariant()[..^6]);
                }

                foreach (var file in provider.Files.Values)
                {
                    string fileNameLower = file.Name.ToLowerInvariant();
                    bool isDirectName = fileNameLower.EndsWith(".ttf") || fileNameLower.EndsWith(".otf") || fileNameLower.EndsWith(".ufont");
                    if (!isDirectName && !fileNameLower.EndsWith(".uasset")) continue;
                    string rawKey = file.Path;
                    string vPath = rawKey.TrimStart('/', '\\').Replace('\\', '/');
                    string lower = vPath.ToLowerInvariant();
                    bool isDirectFontFile = isDirectName;
                    string noUassetExtLower = lower.EndsWith(".uasset") ? lower[..^7] : lower;
                    string fileNoExt = Path.GetFileNameWithoutExtension(lower);
                    bool isExplicitFontHint = ufontBasePaths.Contains(noUassetExtLower)
                        || lower.Contains("/fonts/")
                        || lower.Contains("/font/")
                        || lower.Contains("fontface")
                        || lower.Contains("_font")
                        || lower.Contains("font_")
                        || lower.Contains("typeface")
                        || lower.Contains("compositefont")
                        || lower.Contains("textstyle")
                        || lower.Contains("fontstyle")
                        || lower.Contains("slate/fonts");
                    bool isFiveUiFontContainer = lower.Contains("/5_ui/") && !IsNonUiBinaryAssetName(lower) && !fileNoExt.StartsWith("wbp_") && !fileNoExt.StartsWith("bp_");
                    bool isFontUassetHint = lower.EndsWith(".uasset") && (isExplicitFontHint || isFiveUiFontContainer);

                    if (!isDirectFontFile && !isFontUassetHint) continue;

                    byte[]? bytes = file.SafeRead();
                    if (bytes is null || bytes.Length == 0) continue;

                    if (lower.EndsWith(".ttf") || lower.EndsWith(".otf"))
                    {
                        var (slice, extFound, _) = ExtractSfntFromRawBytes(bytes, vPath);
                        string? previewPath = null;
                        if (slice != null && !string.IsNullOrEmpty(extractDir))
                        {
                            Directory.CreateDirectory(extractDir);
                            string hash8 = ComputeSha256Hex(Encoding.UTF8.GetBytes(vPath))[..8];
                            previewPath = Path.Combine(extractDir, $"{Path.GetFileNameWithoutExtension(vPath)}_{hash8}{extFound ?? ".ttf"}");
                            File.WriteAllBytes(previewPath, slice);
                            extractedPreviewsCount++;
                        }
                        bool isEngine = lower.StartsWith("engine/") || lower.Contains("/engine/");
                        fontAssets[vPath] = new DiscoveredFontDto(
                            Path: vPath,
                            AssetName: Path.GetFileNameWithoutExtension(vPath),
                            Kind: "sfnt_font",
                            UnrealClass: "SFNT",
                            StorageKind: "standalone_sfnt",
                            AssetCategory: isEngine ? "engine" : "game",
                            UeVersion: null,
                            ExportClasses: Array.Empty<string>(),
                            HasFontAtlasTexture: false,
                            IsOfflineAtlas: false,
                            Companions: new[] { vPath },
                            Dependencies: Array.Empty<string>(),
                            ReferencedByAssets: Array.Empty<string>(),
                            CompositeSubFaces: Array.Empty<string>(),
                            SizeBytes: bytes.LongLength,
                            Extracted: slice != null,
                            ExtractedPreviewPath: previewPath,
                            SourceHash: ComputeSha256Hex(slice ?? bytes),
                            Warning: slice == null ? "SFNT payload invalid." : null
                        );
                    }
                    else if (lower.EndsWith(".ufont"))
                    {
                        var (slice, extFound, _) = ExtractSfntFromRawBytes(bytes, vPath);
                        string? previewPath = null;
                        if (slice != null && !string.IsNullOrEmpty(extractDir))
                        {
                            Directory.CreateDirectory(extractDir);
                            string hash8 = ComputeSha256Hex(Encoding.UTF8.GetBytes(vPath))[..8];
                            previewPath = Path.Combine(extractDir, $"{Path.GetFileNameWithoutExtension(vPath)}_{hash8}{extFound ?? ".ttf"}");
                            File.WriteAllBytes(previewPath, slice);
                            extractedPreviewsCount++;
                        }
                        bool isEngine = lower.StartsWith("engine/") || lower.Contains("/engine/");
                        fontAssets[vPath] = new DiscoveredFontDto(
                            Path: vPath,
                            AssetName: Path.GetFileNameWithoutExtension(vPath),
                            Kind: "ufont_container",
                            UnrealClass: "FontFace",
                            StorageKind: "ufont_container",
                            AssetCategory: isEngine ? "engine" : "game",
                            UeVersion: null,
                            ExportClasses: new[] { "FontFace" },
                            HasFontAtlasTexture: false,
                            IsOfflineAtlas: false,
                            Companions: new[] { vPath },
                            Dependencies: Array.Empty<string>(),
                            ReferencedByAssets: Array.Empty<string>(),
                            CompositeSubFaces: Array.Empty<string>(),
                            SizeBytes: bytes.LongLength,
                            Extracted: slice != null,
                            ExtractedPreviewPath: previewPath,
                            SourceHash: ComputeSha256Hex(slice ?? bytes),
                            Warning: slice == null ? "No embedded SFNT payload inside .ufont." : null
                        );
                    }
                    else if (lower.EndsWith(".uasset"))
                    {
                        // Write .uasset + companions to temp dir so UAssetAPI can parse Export structure & FontCacheType
                        string tempUasset = Path.Combine(tempInspectRoot, vPath.Replace('/', Path.DirectorySeparatorChar));
                        string? tDir = Path.GetDirectoryName(tempUasset);
                        if (!string.IsNullOrEmpty(tDir)) Directory.CreateDirectory(tDir);
                        File.WriteAllBytes(tempUasset, bytes);

                        string noExtVirtual = vPath[..^7];
                        string rawNoExtKey = rawKey.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase) ? rawKey[..^7] : rawKey;
                        bool hasCompanionUfont = false;
                        foreach (string compExt in new[] { ".uexp", ".ubulk", ".ufont" })
                        {
                            string compV = noExtVirtual + compExt;
                            string rawCompKey = rawNoExtKey + compExt;
                            if (!provider.Files.TryGetValue(rawCompKey, out var compFile))
                            {
                                provider.Files.TryGetValue(compV, out compFile);
                            }
                            if (compFile != null)
                            {
                                byte[]? compBytes = compFile.SafeRead();
                                if (compBytes != null && compBytes.Length > 0)
                                {
                                    File.WriteAllBytes(Path.Combine(tempInspectRoot, compV.Replace('/', Path.DirectorySeparatorChar)), compBytes);
                                    if (compExt == ".ufont")
                                    {
                                        hasCompanionUfont = true;
                                        pairedUfontToParent[compV] = vPath;
                                    }
                                }
                            }
                        }

                        var (asset, ver, _) = TryLoadUAsset(tempUasset);
                        if (asset != null)
                        {
                            var dto = InspectLoadedFontUAsset(
                                asset,
                                ver,
                                vPath,
                                tempInspectRoot,
                                tempUasset,
                                extractDir,
                                compRel =>
                                {
                                    string full = Path.Combine(tempInspectRoot, compRel.Replace('/', Path.DirectorySeparatorChar));
                                    return File.Exists(full) ? File.ReadAllBytes(full) : null;
                                }
                            );
                            if (dto != null)
                            {
                                if (dto.ExtractedPreviewPath != null) extractedPreviewsCount++;
                                fontAssets[vPath] = dto;
                            }
                            else if (hasCompanionUfont)
                            {
                                warnings.Add($"Font asset '{vPath}' parsed without FontFace/Font exports; retaining standalone .ufont payload.");
                            }
                        }
                        else if (hasCompanionUfont)
                        {
                            warnings.Add($"Font asset '{vPath}' could not be loaded by UAssetAPI; retaining standalone .ufont payload.");
                        }
                    }
                }

                // Package-path-aware + identifier-boundary pass over UI/HUD/Subtitle/Dialogue .uasset headers
                // Prevents naive substring collisions (e.g. "Roboto" matching "RobotoBold").
                var fontCandidates = fontAssets.Values
                    .Select(f => new
                    {
                        f.AssetName,
                        NormPkg = NormalizeVirtualPackagePath(f.Path),
                    })
                    .GroupBy(x => x.NormPkg, StringComparer.OrdinalIgnoreCase)
                    .Select(g => g.First())
                    .ToList();

                var pkgRefMap = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);

                if (fontCandidates.Count > 0)
                {
                    int uiScanned = 0;
                    foreach (var file in provider.Files.Values)
                    {
                        if (uiScanned >= 500) break;
                        if (!file.Name.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase)) continue;
                        string vPath = file.Path.TrimStart('/', '\\').Replace('\\', '/');
                        string lower = vPath.ToLowerInvariant();
                        // Skip Engine UI widgets to avoid reading hundreds of engine assets unnecessarily
                        if (lower.StartsWith("engine/") || lower.Contains("/engine/content/")) continue;
                        if (!IsUiWidgetCandidatePath(lower)) continue;
                        uiScanned++;

                        byte[]? bytes = file.SafeRead();
                        if (bytes is null || bytes.Length == 0 || bytes.Length > 1536 * 1024) continue;
                        string ascii = Encoding.Latin1.GetString(bytes);

                        foreach (var cand in fontCandidates)
                        {
                            // Match either full/partial package path (minus Content/Game prefix) or strict token boundary
                            string shortPkg = cand.NormPkg;
                            int contentIdx = shortPkg.IndexOf("/content/", StringComparison.OrdinalIgnoreCase);
                            if (contentIdx >= 0) shortPkg = shortPkg[(contentIdx + 9)..];
                            bool matched = (shortPkg.Length >= 5 && ascii.Contains(shortPkg, StringComparison.OrdinalIgnoreCase))
                                || ContainsAssetTokenBoundary(ascii, cand.AssetName);

                            if (!matched) continue;

                            if (!pkgRefMap.TryGetValue(cand.NormPkg, out var pkgList))
                            {
                                pkgList = new List<string>();
                                pkgRefMap[cand.NormPkg] = pkgList;
                            }
                            if (pkgList.Count < 25 && !pkgList.Contains(vPath, StringComparer.OrdinalIgnoreCase))
                            {
                                pkgList.Add(vPath);
                            }

                            if (!referenceMap.TryGetValue(cand.AssetName, out var nameList))
                            {
                                nameList = new List<string>();
                                referenceMap[cand.AssetName] = nameList;
                            }
                            if (nameList.Count < 25 && !nameList.Contains(vPath, StringComparer.OrdinalIgnoreCase))
                            {
                                nameList.Add(vPath);
                            }
                        }
                    }
                }

                // Propagate UI widget references from CompositeFont UFont assets down to their referenced FontFace sub-faces
                // Prefer exact package-path lookup, fall back to bare name only when unambiguous.
                var assetsByBaseName = fontAssets.Values
                    .GroupBy(f => f.AssetName, StringComparer.OrdinalIgnoreCase)
                    .ToDictionary(g => g.Key, g => g.ToList(), StringComparer.OrdinalIgnoreCase);

                foreach (var dto in fontAssets.Values)
                {
                    if (dto.CompositeSubFaces.Length == 0) continue;
                    string parentNorm = NormalizeVirtualPackagePath(dto.Path);
                    if (!pkgRefMap.TryGetValue(parentNorm, out var parentRefs) || parentRefs.Count == 0)
                    {
                        if (!referenceMap.TryGetValue(dto.AssetName, out parentRefs) || parentRefs.Count == 0) continue;
                    }
                    foreach (string sub in dto.CompositeSubFaces)
                    {
                        string cleanSub = sub.Contains(':') ? sub[(sub.IndexOf(':') + 1)..] : sub;
                        string trimmed = cleanSub.Trim();
                        string subNorm = NormalizeVirtualPackagePath(trimmed);
                        string? resolvedNorm = null;

                        if (pkgRefMap.ContainsKey(subNorm) || fontAssets.Keys.Any(k => string.Equals(NormalizeVirtualPackagePath(k), subNorm, StringComparison.OrdinalIgnoreCase)))
                        {
                            resolvedNorm = subNorm;
                        }
                        else
                        {
                            string baseSub = Path.GetFileNameWithoutExtension(trimmed);
                            if (baseSub.Length >= 3 && assetsByBaseName.TryGetValue(baseSub, out var matches) && matches.Count == 1)
                            {
                                resolvedNorm = NormalizeVirtualPackagePath(matches[0].Path);
                            }
                        }

                        if (resolvedNorm != null)
                        {
                            if (!pkgRefMap.TryGetValue(resolvedNorm, out var subRefs))
                            {
                                subRefs = new List<string>();
                                pkgRefMap[resolvedNorm] = subRefs;
                            }
                            foreach (string pr in parentRefs)
                            {
                                if (subRefs.Count < 25 && !subRefs.Contains(pr, StringComparer.OrdinalIgnoreCase))
                                {
                                    subRefs.Add(pr);
                                }
                            }
                        }
                    }
                }

                // Store exact package-path refs back into referenceMap keyed by full virtual path too
                foreach (var kv in fontAssets)
                {
                    string norm = NormalizeVirtualPackagePath(kv.Key);
                    if (pkgRefMap.TryGetValue(norm, out var exactRefs) && exactRefs.Count > 0)
                    {
                        referenceMap[kv.Key] = exactRefs;
                    }
                }

                foreach (var kv in fontAssets)
                {
                    // Skip duplicate standalone .ufont entry ONLY if its parent .uasset is actually present and tracks a .ufont companion
                    if (kv.Value.Kind == "ufont_container"
                        && pairedUfontToParent.TryGetValue(kv.Key, out var parentUassetPath)
                        && fontAssets.TryGetValue(parentUassetPath, out var parentDto)
                        && (string.Equals(parentDto.StorageKind, "ufont_container", StringComparison.OrdinalIgnoreCase)
                            || parentDto.Companions.Any(c => c.EndsWith(".ufont", StringComparison.OrdinalIgnoreCase))))
                    {
                        continue;
                    }
                    var dto = kv.Value;
                    if (referenceMap.TryGetValue(kv.Key, out var exactRefs) && exactRefs.Count > 0)
                    {
                        dto = dto with { ReferencedByAssets = exactRefs.ToArray() };
                    }
                    else if (referenceMap.TryGetValue(dto.AssetName, out var refs) && refs.Count > 0)
                    {
                        dto = dto with { ReferencedByAssets = refs.ToArray() };
                    }
                    results.Add(dto);
                }
            }
        }
        finally
        {
            try { Directory.Delete(tempInspectRoot, true); } catch { }
        }

        string? outDir = Path.GetDirectoryName(outputJson);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);
        File.WriteAllText(outputJson, JsonSerializer.Serialize(new
        {
            ok = true,
            cue4ParseUsed = true,
            mountedFiles,
            extractedPreviewsCount,
            fontAssetCount = results.Count,
            fonts = results,
            warnings,
        }, JsonOpts));

        return WriteJson(new
        {
            ok = true,
            cue4ParseUsed = true,
            mountedFiles,
            extractedPreviewsCount,
            fontAssetCount = results.Count,
            outputJson,
        });
    }

    private static int RunRebuildFont(string[] args)
    {
        if (args.Length < 3) return WriteError("Usage: rebuild-font <originalFontPath> <replacementSfntPath> <outputPath>");
        string originalPath = Path.GetFullPath(args[0]);
        string replacementPath = Path.GetFullPath(args[1]);
        string outputPath = Path.GetFullPath(args[2]);

        if (!File.Exists(originalPath)) return WriteError($"Original font asset not found: {originalPath}");
        if (!File.Exists(replacementPath)) return WriteError($"Replacement font file not found: {replacementPath}");
        if (string.Equals(originalPath, outputPath, StringComparison.OrdinalIgnoreCase))
        {
            return WriteError("Output path must differ from original game font path.");
        }

        byte[] repBytes = File.ReadAllBytes(replacementPath);
        if (!HasValidSfntPayload(repBytes))
        {
            return WriteError("Replacement font is not a valid TrueType/OpenType binary with a Unicode cmap table.");
        }

        string? outDir = Path.GetDirectoryName(outputPath);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);

        string origLower = originalPath.ToLowerInvariant();

        // Direct .ttf / .otf replacement
        if (origLower.EndsWith(".ttf") || origLower.EndsWith(".otf"))
        {
            File.WriteAllBytes(outputPath, repBytes);
            bool valid = HasValidSfntPayload(File.ReadAllBytes(outputPath));
            if (!valid) return WriteError("Post-write validation failed on rebuilt SFNT output.");
            return WriteJson(new
            {
                ok = true,
                method = "sfnt_direct",
                validated = true,
                outputPath,
                sizeBytes = repBytes.LongLength,
            });
        }

        // Direct .ufont SFNT container replacement (UE stores bulk SFNT bytes inside .ufont)
        if (origLower.EndsWith(".ufont"))
        {
            File.WriteAllBytes(outputPath, repBytes);
            bool valid = HasValidSfntPayload(File.ReadAllBytes(outputPath));
            if (!valid) return WriteError("Post-write validation failed on rebuilt .ufont container.");
            return WriteJson(new
            {
                ok = true,
                method = "ufont_sfnt_replace",
                validated = true,
                outputPath,
                sizeBytes = repBytes.LongLength,
            });
        }

        // Unreal .uasset Font / FontFace inspection & safe rebuild
        if (origLower.EndsWith(".uasset"))
        {
            var (asset, _, err) = TryLoadUAsset(originalPath);
            if (asset is null)
            {
                return WriteError($"Cannot rebuild cooked .uasset structure: {err}");
            }

            bool isOfflineAtlas = false;
            var subFaces = new List<string>();
            var hints = new List<string>();
            var objectRefs = new List<string>();
            bool hasFontFaceExport = false;

            foreach (var export in asset.Exports)
            {
                string cls = export.GetExportClassType()?.ToString() ?? string.Empty;
                if (cls.Contains("FontFace", StringComparison.OrdinalIgnoreCase)) hasFontFaceExport = true;
                if (export is NormalExport norm && norm.Data != null)
                {
                    foreach (var prop in norm.Data)
                    {
                        InspectUFontProperties(asset, prop, ref isOfflineAtlas, subFaces, hints, objectRefs);
                    }
                }
            }

            if (isOfflineAtlas && !hasFontFaceExport)
            {
                return WriteError("Offline pre-rendered bitmap UFont atlas cannot be automatically rebuilt into Georgian glyphs.");
            }

            // If a companion .ufont exists alongside the .uasset, replace the .ufont payload and verify
            string companionUfont = Path.Combine(
                Path.GetDirectoryName(originalPath) ?? ".",
                Path.GetFileNameWithoutExtension(originalPath) + ".ufont"
            );
            if (File.Exists(companionUfont))
            {
                string outUfont = Path.Combine(
                    Path.GetDirectoryName(outputPath) ?? ".",
                    Path.GetFileNameWithoutExtension(outputPath) + ".ufont"
                );
                File.WriteAllBytes(outUfont, repBytes);
                bool validUfont = HasValidSfntPayload(File.ReadAllBytes(outUfont));
                if (!validUfont) return WriteError("Companion .ufont validation failed after rebuild.");
                return WriteJson(new
                {
                    ok = true,
                    method = "ufont_sfnt_replace",
                    validated = true,
                    outputPath = outUfont,
                    sizeBytes = repBytes.LongLength,
                });
            }

            if (!hasFontFaceExport)
            {
                return WriteError("CompositeFont UAsset delegates glyphs to FontFace sub-assets and has no direct SFNT/ufont payload to replace.");
            }

            // First try UAssetAPI-managed FFontFaceData resize inside NormalExport.Extras
            // This handles replacement fonts that are LARGER than the original embedded SFNT because
            // asset.Write(...) automatically updates SerialSize / SerialOffset across .uasset & .uexp!
            foreach (var export in asset.Exports)
            {
                if (export is not NormalExport norm || norm.Extras == null || norm.Extras.Length < 20) continue;
                int extraSfnt = FindSfntHeaderOffset(norm.Extras);
                if (extraSfnt < 4) continue;
                int origSfntLen = ComputeSfntPayloadLength(norm.Extras, extraSfnt);
                if (origSfntLen <= 0 || extraSfnt + origSfntLen > norm.Extras.Length) continue;

                int storedLen = BitConverter.ToInt32(norm.Extras, extraSfnt - 4);
                bool hasExactInt32Len = storedLen == origSfntLen;
                if (!hasExactInt32Len && repBytes.Length > origSfntLen) continue;

                byte[] newExtras;
                if (hasExactInt32Len)
                {
                    int tailOffset = extraSfnt + origSfntLen;
                    int tailLen = norm.Extras.Length - tailOffset;
                    newExtras = new byte[extraSfnt + repBytes.Length + tailLen];
                    Buffer.BlockCopy(norm.Extras, 0, newExtras, 0, extraSfnt - 4);
                    Buffer.BlockCopy(BitConverter.GetBytes(repBytes.Length), 0, newExtras, extraSfnt - 4, 4);
                    Buffer.BlockCopy(repBytes, 0, newExtras, extraSfnt, repBytes.Length);
                    if (tailLen > 0)
                    {
                        Buffer.BlockCopy(norm.Extras, tailOffset, newExtras, extraSfnt + repBytes.Length, tailLen);
                    }
                }
                else
                {
                    newExtras = new byte[norm.Extras.Length];
                    Buffer.BlockCopy(norm.Extras, 0, newExtras, 0, norm.Extras.Length);
                    Array.Clear(newExtras, extraSfnt, origSfntLen);
                    Buffer.BlockCopy(repBytes, 0, newExtras, extraSfnt, repBytes.Length);
                }

                norm.Extras = newExtras;
                asset.Write(outputPath);

                var (reloadedFont, _, reloadFontErr) = TryLoadUAsset(outputPath);
                if (reloadedFont == null)
                {
                    return WriteError($"Post-rebuild FontFace .uasset reload failed: {reloadFontErr}");
                }

                string outUexp = Path.ChangeExtension(outputPath, ".uexp");
                byte[] verifyBuf = File.Exists(outUexp) ? File.ReadAllBytes(outUexp) : File.ReadAllBytes(outputPath);
                var (verifySlice, _, _) = ExtractSfntFromRawBytes(verifyBuf, outUexp);
                if (verifySlice == null || !HasValidSfntPayload(verifySlice))
                {
                    return WriteError("Post-write validation failed: rebuilt FontFace SFNT payload has invalid tables.");
                }

                var stagedFiles = new List<string> { outputPath };
                if (File.Exists(outUexp)) stagedFiles.Add(outUexp);

                return WriteJson(new
                {
                    ok = true,
                    method = "uasset_fontface_rebuild",
                    validated = true,
                    outputPath,
                    stagedPaths = stagedFiles.ToArray(),
                    sizeBytes = File.Exists(outUexp) ? new FileInfo(outUexp).Length : new FileInfo(outputPath).Length,
                    originalSlotBytes = origSfntLen,
                    replacementBytes = repBytes.Length,
                });
            }

            // Fallback: Safe inline SFNT payload replacement when replacement bytes fit inside the existing embedded slot.
            // Never corrupt table offsets and never report fake validated success.
            string[] inlineCandidates =
            {
                originalPath,
                Path.Combine(Path.GetDirectoryName(originalPath) ?? ".", Path.GetFileNameWithoutExtension(originalPath) + ".uexp"),
                Path.Combine(Path.GetDirectoryName(originalPath) ?? ".", Path.GetFileNameWithoutExtension(originalPath) + ".ubulk"),
            };

            foreach (string candPath in inlineCandidates)
            {
                if (!File.Exists(candPath)) continue;
                byte[] origBuf = File.ReadAllBytes(candPath);
                int sfntOffset = FindSfntHeaderOffset(origBuf);
                if (sfntOffset < 0) continue;

                int origSfntLen = ComputeSfntPayloadLength(origBuf, sfntOffset);
                if (origSfntLen <= 0) continue;

                if (repBytes.Length <= origSfntLen)
                {
                    byte[] patched = new byte[origBuf.Length];
                    Buffer.BlockCopy(origBuf, 0, patched, 0, origBuf.Length);
                    // Zero the original SFNT slot before writing replacement bytes so trailing bytes stay deterministic
                    Array.Clear(patched, sfntOffset, origSfntLen);
                    Buffer.BlockCopy(repBytes, 0, patched, sfntOffset, repBytes.Length);

                    string outSibling = string.Equals(candPath, originalPath, StringComparison.OrdinalIgnoreCase)
                        ? outputPath
                        : Path.Combine(
                            Path.GetDirectoryName(outputPath) ?? ".",
                            Path.GetFileNameWithoutExtension(outputPath) + Path.GetExtension(candPath)
                        );
                    File.WriteAllBytes(outSibling, patched);

                    var stagedFiles = new List<string>();
                    // Copy companion .uasset/.uexp/.ubulk siblings alongside output when patching a sibling file
                    if (!string.Equals(candPath, originalPath, StringComparison.OrdinalIgnoreCase))
                    {
                        if (File.Exists(originalPath) && !string.Equals(originalPath, outputPath, StringComparison.OrdinalIgnoreCase))
                        {
                            File.Copy(originalPath, outputPath, overwrite: true);
                            stagedFiles.Add(outputPath);
                        }
                    }
                    stagedFiles.Add(outSibling);

                    // Validate post-write SFNT slice
                    byte[] verifyBuf = File.ReadAllBytes(outSibling);
                    int verifyOffset = FindSfntHeaderOffset(verifyBuf);
                    if (verifyOffset < 0)
                    {
                        return WriteError("Post-write validation failed: SFNT header missing in patched inline asset.");
                    }
                    int verifyLen = ComputeSfntPayloadLength(verifyBuf, verifyOffset);
                    if (verifyLen <= 0 || verifyOffset + verifyLen > verifyBuf.Length)
                    {
                        return WriteError("Post-write validation failed: patched SFNT length is invalid.");
                    }
                    byte[] verifySlice = new byte[verifyLen];
                    Buffer.BlockCopy(verifyBuf, verifyOffset, verifySlice, 0, verifyLen);
                    if (!HasValidSfntPayload(verifySlice))
                    {
                        return WriteError("Post-write validation failed: patched inline SFNT payload has invalid cmap/tables.");
                    }

                    return WriteJson(new
                    {
                        ok = true,
                        method = "uasset_inline_sfnt_replace",
                        validated = true,
                        outputPath = outSibling,
                        stagedPaths = stagedFiles.Distinct(StringComparer.OrdinalIgnoreCase).ToArray(),
                        sizeBytes = patched.LongLength,
                        originalSlotBytes = origSfntLen,
                        replacementBytes = repBytes.Length,
                    });
                }

                return WriteError($"Embedded FontFace inline SFNT payload ({origSfntLen} bytes) is smaller than replacement font ({repBytes.Length} bytes) in {Path.GetFileName(candPath)}. Use a subsetted/smaller Georgian TTF or replace the companion .ufont / CompositeFont sub-asset.");
            }

            return WriteError("Embedded FontFace .uasset has no companion .ufont and no detectable inline SFNT payload. Cannot safely rewrite without original font bulk data.");
        }

        return WriteError($"Unsupported font container extension for rebuild: {Path.GetExtension(originalPath)}");
    }

    private static int RunExtractArchiveFontAssets(string[] args)
    {
        if (args.Length < 3)
        {
            return WriteError("Usage: extract-archive-assets <gameOrPaksDir> <outputDir> <virtualPath1> [virtualPath2...] [--aes <hex>]");
        }

        string sourceDir = Path.GetFullPath(args[0]);
        string outputDir = Path.GetFullPath(args[1]);
        string? aesHex = null;
        var targets = new List<string>();

        for (int i = 2; i < args.Length; i++)
        {
            if (args[i] == "--aes" && i + 1 < args.Length)
            {
                aesHex = args[++i];
            }
            else if (!string.IsNullOrWhiteSpace(args[i]))
            {
                targets.Add(NormalizeVirtualPackagePath(args[i]));
            }
        }

        if (!Directory.Exists(sourceDir)) return WriteError($"Source directory not found: {sourceDir}");
        if (targets.Count == 0) return WriteError("No target asset paths specified.");

        var provider = MountProvider(sourceDir, aesHex);
        if (provider is null) return WriteError("Failed to mount Unreal Engine archives (.pak/.utoc).");

        var targetSet = new HashSet<string>(targets, StringComparer.OrdinalIgnoreCase);
        var extractedFiles = new List<string>();
        var allowedExts = new[] { ".uasset", ".uexp", ".ubulk", ".uptnl", ".ufont", ".ttf", ".otf", ".locres", ".locmeta" };

        Directory.CreateDirectory(outputDir);
        using (provider)
        {
            foreach (var file in provider.Files.Values)
            {
                string ext = Path.GetExtension(file.Name);
                if (!allowedExts.Any(e => string.Equals(e, ext, StringComparison.OrdinalIgnoreCase))) continue;

                string vPath = file.Path.TrimStart('/', '\\').Replace('\\', '/');
                string norm = NormalizeVirtualPackagePath(vPath);
                if (!targetSet.Contains(norm)) continue;

                byte[]? bytes = file.SafeRead();
                if (bytes is null || bytes.Length == 0) continue;

                string dest = Path.Combine(outputDir, vPath.Replace('/', Path.DirectorySeparatorChar));
                string? destParent = Path.GetDirectoryName(dest);
                if (!string.IsNullOrEmpty(destParent)) Directory.CreateDirectory(destParent);
                File.WriteAllBytes(dest, bytes);
                extractedFiles.Add(dest);
            }
        }

        return WriteJson(new
        {
            ok = true,
            extractedCount = extractedFiles.Count,
            files = extractedFiles,
        });
    }

    private static int RunRebuildCompositeFont(string[] args)
    {
        if (args.Length < 2)
        {
            return WriteError("Usage: rebuild-composite-font <compositeUassetPath> <outputUassetPath> [--subface <targetPath>]");
        }
        string originalPath = Path.GetFullPath(args[0]);
        string outputPath = Path.GetFullPath(args[1]);
        if (!File.Exists(originalPath)) return WriteError($"CompositeFont .uasset not found: {originalPath}");

        var (asset, ver, err) = TryLoadUAsset(originalPath);
        if (asset is null)
        {
            return WriteError($"Cannot inspect CompositeFont .uasset via UAssetAPI: {err}");
        }

        bool isOfflineAtlas = false;
        var subFaces = new List<string>();
        var hints = new List<string>();
        var objectRefs = new List<string>();
        foreach (var export in asset.Exports)
        {
            if (export is NormalExport norm && norm.Data != null)
            {
                foreach (var prop in norm.Data)
                {
                    InspectUFontProperties(asset, prop, ref isOfflineAtlas, subFaces, hints, objectRefs);
                }
            }
        }

        if (isOfflineAtlas)
        {
            return WriteError("Target UFont is an Offline bitmap atlas, not a runtime CompositeFont.");
        }

        string? outDir = Path.GetDirectoryName(outputPath);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);

        // Return exact discovered sub-faces so QartuGame rebuilds each referenced FontFace/.ufont sub-asset
        // directly instead of blindly rewriting cooked composite structs that may crash UE.
        return WriteJson(new
        {
            ok = true,
            method = "composite_subface_rebuild",
            validated = false,
            ueVersion = ver?.ToString(),
            subFaces = subFaces.Distinct(StringComparer.OrdinalIgnoreCase).ToArray(),
            objectRefs = objectRefs.Distinct(StringComparer.OrdinalIgnoreCase).ToArray(),
            note = "CompositeFont delegates glyphs to its referenced FontFace/.ufont sub-assets; rebuild those sub-assets directly.",
        });
    }

    private static int ComputeSfntPayloadLength(byte[] buf, int offset)
    {
        if (offset < 0 || offset + 12 > buf.Length) return -1;
        int numTables = (buf[offset + 4] << 8) | buf[offset + 5];
        if (numTables < 4 || numTables > 64) return -1;
        int dirEnd = offset + 12 + numTables * 16;
        if (dirEnd > buf.Length) return -1;

        long maxEnd = 12 + numTables * 16;
        for (int t = 0; t < numTables; t++)
        {
            int entry = offset + 12 + t * 16;
            uint tblOff = ((uint)buf[entry + 8] << 24) | ((uint)buf[entry + 9] << 16) | ((uint)buf[entry + 10] << 8) | buf[entry + 11];
            uint tblLen = ((uint)buf[entry + 12] << 24) | ((uint)buf[entry + 13] << 16) | ((uint)buf[entry + 14] << 8) | buf[entry + 15];
            long end = (long)tblOff + tblLen;
            if (end > maxEnd) maxEnd = end;
        }
        if (maxEnd <= 0 || offset + maxEnd > buf.Length) return -1;
        return (int)maxEnd;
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
