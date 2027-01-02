using System.Text.Json;
using System.Text.Json.Serialization;
using AssetsTools.NET;
using AssetsTools.NET.Extra;
using AssetsTools.NET.MonoCecil;
using AssetsTools.NET.Cpp2IL;

// QartuUnityHelper — Companion .NET 10 CLI for QartuGame Unity Localization Pipeline
// Powered by MIT-licensed AssetsTools.NET 3.0.6, Mono.Cecil 0.11.6, and LibCpp2IL/Cpp2IL.
//
// Commands:
//   --version
//   inspect <assetOrBundlePath> [--classdata <classdata.tpk>]
//   dump-typetrees <gameDataDir> <outputJsonPath> [--classdata <classdata.tpk>] [--target <assetOrBundlePath>]
//   repack-bundle <inputBundlePath> <outputBundlePath> --compression <none|lz4|lzma>
//
// Strictly read-only on game binaries, Managed DLLs, GameAssembly.dll, and global-metadata.dat.

const string HelperVersion = "1.0.0";

var jsonOptions = new JsonSerializerOptions
{
    WriteIndented = false,
    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
};

if (args.Length == 0 || args[0] == "--version" || args[0] == "-v")
{
    Console.WriteLine(JsonSerializer.Serialize(new
    {
        name = "QartuUnityHelper",
        version = HelperVersion,
        runtime = Environment.Version.ToString(),
        libraries = new[]
        {
            "AssetsTools.NET 3.0.6 (MIT)",
            "AssetsTools.NET.MonoCecil 3.0.6 (MIT)",
            "AssetsTools.NET.Cpp2IL 3.0.6 (MIT)",
            "Mono.Cecil 0.11.6 (MIT)",
        },
        commands = new[] { "--version", "inspect", "dump-typetrees", "repack-bundle" },
    }, jsonOptions));
    return 0;
}

string command = args[0].ToLowerInvariant();
try
{
    return command switch
    {
        "inspect" => RunInspect(args, jsonOptions),
        "dump-typetrees" => RunDumpTypeTrees(args, jsonOptions),
        "repack-bundle" => RunRepackBundle(args, jsonOptions),
        _ => WriteError($"Unknown command: {command}", 2, jsonOptions),
    };
}
catch (Exception ex)
{
    return WriteError($"{ex.GetType().Name}: {ex.Message}", 1, jsonOptions);
}

static int WriteError(string message, int exitCode, JsonSerializerOptions opts)
{
    Console.Error.WriteLine(JsonSerializer.Serialize(new { ok = false, error = message }, opts));
    return exitCode;
}

static string? GetFlagValue(string[] args, string flagName)
{
    for (int i = 1; i < args.Length - 1; i++)
    {
        if (string.Equals(args[i], flagName, StringComparison.OrdinalIgnoreCase))
            return args[i + 1];
    }
    return null;
}

static int RunInspect(string[] args, JsonSerializerOptions opts)
{
    if (args.Length < 2)
        return WriteError("Usage: inspect <assetOrBundlePath> [--classdata <classdata.tpk>]", 2, opts);

    string targetPath = Path.GetFullPath(args[1]);
    if (!File.Exists(targetPath))
        return WriteError($"File not found: {targetPath}", 3, opts);

    string? classDataPath = GetFlagValue(args, "--classdata");
    var manager = new AssetsManager();
    bool hasClassData = false;
    if (!string.IsNullOrEmpty(classDataPath) && File.Exists(classDataPath))
    {
        manager.LoadClassPackage(classDataPath);
        hasClassData = true;
    }

    try
    {
        bool isBundle = LooksLikeUnityBundle(targetPath);
        if (isBundle)
        {
            var bunInst = manager.LoadBundleFile(targetPath, unpackIfCompressed: true);
            var bunFile = bunInst.file;
            var dirInfos = bunFile.BlockAndDirInfo.DirectoryInfos
                .Select(d => new { name = d.Name, offset = d.Offset, size = d.DecompressedSize, flags = d.Flags })
                .ToList();
            Console.WriteLine(JsonSerializer.Serialize(new
            {
                ok = true,
                kind = "bundle",
                path = targetPath,
                unityVersion = bunFile.Header.EngineVersion,
                formatVersion = bunFile.Header.Version,
                flags = (uint)bunFile.Header.FileFlags,
                compressionType = bunFile.GetCompressionType().ToString(),
                hasClassData,
                directoryCount = dirInfos.Count,
                directories = dirInfos.Take(500).ToList(),
            }, opts));
            return 0;
        }
        else
        {
            var assetsInst = manager.LoadAssetsFile(targetPath, loadDeps: false);
            var file = assetsInst.file;
            var unityVersion = file.Metadata.UnityVersion;
            if (hasClassData && !string.IsNullOrEmpty(unityVersion))
            {
                try { manager.LoadClassDatabaseFromPackage(unityVersion); } catch { /* version absent in tpk */ }
            }
            var countsByClass = file.AssetInfos
                .GroupBy(a => a.TypeId)
                .OrderByDescending(g => g.Count())
                .Take(40)
                .Select(g => new { classId = g.Key, count = g.Count() })
                .ToList();
            Console.WriteLine(JsonSerializer.Serialize(new
            {
                ok = true,
                kind = "serialized_file",
                path = targetPath,
                unityVersion,
                formatVersion = file.Header.Version,
                typeTreeEnabled = file.Metadata.TypeTreeEnabled,
                objectCount = file.AssetInfos.Count,
                hasClassData,
                topClasses = countsByClass,
            }, opts));
            return 0;
        }
    }
    finally
    {
        manager.UnloadAll();
    }
}

static int RunDumpTypeTrees(string[] args, JsonSerializerOptions opts)
{
    if (args.Length < 3)
        return WriteError("Usage: dump-typetrees <gameDataDir> <outputJsonPath> [--classdata <classdata.tpk>] [--target <assetOrBundlePath>]", 2, opts);

    string dataDir = Path.GetFullPath(args[1]);
    string outputPath = Path.GetFullPath(args[2]);
    if (!Directory.Exists(dataDir))
        return WriteError($"Game data directory not found: {dataDir}", 3, opts);

    string? classDataPath = GetFlagValue(args, "--classdata");
    string? targetAsset = GetFlagValue(args, "--target");

    var manager = new AssetsManager();
    string generatorUsed = "none";
    var warnings = new List<string>();
    var dumpedTypes = new List<object>();

    try
    {
        if (!string.IsNullOrEmpty(classDataPath) && File.Exists(classDataPath))
        {
            manager.LoadClassPackage(classDataPath);
        }

        string managedDir = Path.Combine(dataDir, "Managed");
        if (Directory.Exists(managedDir) && File.Exists(Path.Combine(managedDir, "Assembly-CSharp.dll")))
        {
            manager.MonoTempGenerator = new MonoCecilTempGenerator(managedDir);
            generatorUsed = "mono_cecil";
        }
        else
        {
            var il2cppFiles = FindCpp2IlFiles.Find(dataDir);
            if (il2cppFiles.success)
            {
                manager.MonoTempGenerator = new Cpp2IlTempGenerator(il2cppFiles.metaPath, il2cppFiles.asmPath);
                generatorUsed = "il2cpp_cpp2il";
            }
            else
            {
                warnings.Add("Neither Managed/Assembly-CSharp.dll nor IL2CPP GameAssembly/global-metadata.dat found.");
            }
        }

        string? unityVersion = null;
        var filesToScan = new List<string>();
        if (!string.IsNullOrEmpty(targetAsset) && File.Exists(targetAsset))
        {
            filesToScan.Add(Path.GetFullPath(targetAsset));
        }
        else
        {
            string resAssets = Path.Combine(dataDir, "resources.assets");
            if (File.Exists(resAssets)) filesToScan.Add(resAssets);
            foreach (var sa in Directory.EnumerateFiles(dataDir, "sharedassets*.assets").Take(8))
                filesToScan.Add(sa);
        }

        var seenTypes = new HashSet<string>(StringComparer.Ordinal);
        string sourceLabel = generatorUsed == "il2cpp_cpp2il" ? "il2cpp_helper" : "external_classdb";

        foreach (var filePath in filesToScan)
        {
            AssetsFileInstance? inst = null;
            try
            {
                if (LooksLikeUnityBundle(filePath))
                {
                    var bun = manager.LoadBundleFile(filePath, unpackIfCompressed: true);
                    for (int i = 0; i < bun.file.BlockAndDirInfo.DirectoryInfos.Count; i++)
                    {
                        var dir = bun.file.BlockAndDirInfo.DirectoryInfos[i];
                        if ((dir.Flags & 4) == 0) continue;
                        var subInst = manager.LoadAssetsFileFromBundle(bun, i, loadDeps: false);
                        ExtractMonoBehaviourTemplates(manager, subInst, sourceLabel, seenTypes, dumpedTypes, ref unityVersion, warnings);
                    }
                }
                else
                {
                    inst = manager.LoadAssetsFile(filePath, loadDeps: true);
                    ExtractMonoBehaviourTemplates(manager, inst, sourceLabel, seenTypes, dumpedTypes, ref unityVersion, warnings);
                }
            }
            catch (Exception ex)
            {
                warnings.Add($"Skipped {Path.GetFileName(filePath)}: {ex.Message}");
            }
        }

        string? outDir = Path.GetDirectoryName(outputPath);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);

        var payload = new
        {
            unityVersion = unityVersion ?? "unknown",
            generatedBy = $"QartuUnityHelper/{HelperVersion} ({generatorUsed})",
            types = dumpedTypes,
        };
        File.WriteAllText(outputPath, JsonSerializer.Serialize(payload, opts));

        Console.WriteLine(JsonSerializer.Serialize(new
        {
            ok = true,
            generatorUsed,
            unityVersion = unityVersion ?? "unknown",
            outputPath,
            typesDumped = dumpedTypes.Count,
            warnings,
        }, opts));
        return 0;
    }
    finally
    {
        manager.UnloadAll();
    }
}

static void ExtractMonoBehaviourTemplates(
    AssetsManager manager,
    AssetsFileInstance assetsInst,
    string sourceLabel,
    HashSet<string> seenTypes,
    List<object> dumpedTypes,
    ref string? unityVersion,
    List<string> warnings)
{
    unityVersion ??= assetsInst.file.Metadata.UnityVersion;
    if (manager.ClassPackage != null && !string.IsNullOrEmpty(unityVersion))
    {
        try { manager.LoadClassDatabaseFromPackage(unityVersion); } catch { /* ignore */ }
    }

    foreach (var info in assetsInst.file.GetAssetsOfType(AssetClassID.MonoBehaviour))
    {
        if (dumpedTypes.Count >= 2000) break;
        try
        {
            var bf = manager.GetBaseField(assetsInst, info, AssetReadFlags.SkipMonoBehaviourFields);
            var scriptPtr = bf["m_Script"];
            var scriptExt = manager.GetExtAsset(assetsInst, scriptPtr);
            if (scriptExt.baseField == null) continue;
            string className = scriptExt.baseField["m_ClassName"].AsString;
            string ns = scriptExt.baseField["m_Namespace"].AsString;
            string fullName = string.IsNullOrEmpty(ns) ? className : $"{ns}.{className}";
            if (string.IsNullOrEmpty(className) || seenTypes.Contains(fullName)) continue;

            var fullTemplate = manager.GetTemplateBaseField(assetsInst, info);
            if (fullTemplate == null) continue;

            var nodes = new List<object>();
            FlattenTemplateNodes(fullTemplate, 0, nodes);
            if (nodes.Count == 0) continue;

            seenTypes.Add(fullName);
            dumpedTypes.Add(new
            {
                fullName,
                source = sourceLabel,
                formatVersion = assetsInst.file.Header.Version,
                nodes,
            });
        }
        catch (Exception ex)
        {
            if (warnings.Count < 50)
                warnings.Add($"MonoBehaviour pathId={info.PathId}: {ex.Message}");
        }
    }
}

static void FlattenTemplateNodes(AssetTypeTemplateField field, int level, List<object> nodes)
{
    if (nodes.Count >= 4096 || level > 32) return;
    nodes.Add(new
    {
        level,
        type = field.Type,
        name = field.Name,
        byteSize = field.IsArray ? -1 : -1,
        metaFlag = field.IsAligned ? 0x4000 : 0,
        typeFlags = field.IsArray ? 1 : 0,
        version = 1,
    });
    if (field.Children == null) return;
    foreach (var child in field.Children)
    {
        FlattenTemplateNodes(child, level + 1, nodes);
    }
}

static int RunRepackBundle(string[] args, JsonSerializerOptions opts)
{
    if (args.Length < 3)
        return WriteError("Usage: repack-bundle <inputBundlePath> <outputBundlePath> --compression <none|lz4|lzma>", 2, opts);

    string inputPath = Path.GetFullPath(args[1]);
    string outputPath = Path.GetFullPath(args[2]);
    if (!File.Exists(inputPath))
        return WriteError($"Input bundle not found: {inputPath}", 3, opts);

    string compStr = (GetFlagValue(args, "--compression") ?? "lz4").ToLowerInvariant();
    AssetBundleCompressionType compType = compStr switch
    {
        "none" => AssetBundleCompressionType.NONE,
        "lz4" => AssetBundleCompressionType.LZ4,
        "lzma" => AssetBundleCompressionType.LZMA,
        _ => throw new ArgumentException($"Unsupported compression mode: {compStr}"),
    };

    var manager = new AssetsManager();
    try
    {
        var bunInst = manager.LoadBundleFile(inputPath, unpackIfCompressed: true);
        string? outDir = Path.GetDirectoryName(outputPath);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);

        using var outFs = File.Create(outputPath);
        using var writer = new AssetsFileWriter(outFs);
        bunInst.file.Pack(writer, compType);

        Console.WriteLine(JsonSerializer.Serialize(new
        {
            ok = true,
            inputPath,
            outputPath,
            compression = compStr,
            outputBytes = new FileInfo(outputPath).Length,
        }, opts));
        return 0;
    }
    finally
    {
        manager.UnloadAll();
    }
}

static bool LooksLikeUnityBundle(string path)
{
    using var fs = File.OpenRead(path);
    Span<byte> buf = stackalloc byte[8];
    int read = fs.Read(buf);
    if (read < 8) return false;
    string head = System.Text.Encoding.ASCII.GetString(buf.Slice(0, read));
    return head.StartsWith("UnityFS") || head.StartsWith("UnityRaw") || head.StartsWith("UnityWeb");
}
