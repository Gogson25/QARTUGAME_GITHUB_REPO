using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using AssetsTools.NET;
using AssetsTools.NET.Cpp2IL;
using AssetsTools.NET.Extra;

// QartuUnityHelper — Companion .NET 10 CLI for QartuGame Unity Localization Pipeline
// Powered by MIT-licensed AssetsTools.NET 3.0.6, AssetsTools.NET.MonoCecil 3.0.6,
// AssetsTools.NET.Cpp2IL 3.0.6, and Mono.Cecil 0.11.6.
//
// Commands:
//   --version
//   inspect <assetOrBundlePath> [--classdata <classdata.tpk>]
//   dump-typetrees <gameDataDir> <outputJsonPath> [--classdata <classdata.tpk>] [--target <assetOrBundlePath>] [--max-files <N>] [--max-types <N>]
//   repack-bundle <inputBundlePath> <outputBundlePath> --compression <none|lz4|lzma> [--replace <nodePath>=<filePath>] [--patches <patchJsonPath>]
//   patch-assets <inputAssetsPath> <outputAssetsPath> --patches <patchJsonPath>
//
// Strictly read-only on game binaries, Managed DLLs, GameAssembly.dll, and global-metadata.dat.

internal static class Program
{
    private const string HelperVersion = "1.1.0";

    public static int Main(string[] args)
    {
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
                commands = new[] { "--version", "inspect", "dump-typetrees", "repack-bundle", "patch-assets" },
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
                "patch-assets" => RunPatchAssets(args, jsonOptions),
                _ => WriteError($"Unknown command: {command}", 2, jsonOptions),
            };
        }
        catch (Exception ex)
        {
            var frames = (ex.StackTrace ?? "").Split('\n').Select(f => f.Trim()).Where(f => f.Contains("Program.") || f.Contains("AssetsTools")).Take(3);
            return WriteError($"{ex.GetType().Name}: {ex.Message} [{string.Join(" <- ", frames)}]", 1, jsonOptions);
        }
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

static List<string> GetAllFlagValues(string[] args, string flagName)
{
    var list = new List<string>();
    for (int i = 1; i < args.Length - 1; i++)
    {
        if (string.Equals(args[i], flagName, StringComparison.OrdinalIgnoreCase))
            list.Add(args[i + 1]);
    }
    return list;
}

static int? GetIntFlag(string[] args, string flagName)
{
    string? raw = GetFlagValue(args, flagName);
    if (string.IsNullOrWhiteSpace(raw)) return null;
    return int.TryParse(raw, out int parsed) ? parsed : null;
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
            if (IsUnityFsLzham(targetPath))
            {
                return WriteError("LZHAM compression is distinct from LZMA and is not supported by AssetsTools.NET / QartuUnityHelper.", 4, opts);
            }
            var bunInst = manager.LoadBundleFile(targetPath, unpackIfPacked: false);
            var rawComp = bunInst.file.GetCompressionType();
            uint rawFlags = (uint)(bunInst.file.Header.FileStreamHeader?.Flags ?? 0);
            if ((rawFlags & 0x3fu) == 4u)
            {
                return WriteError("LZHAM compression is distinct from LZMA and is not supported by AssetsTools.NET / QartuUnityHelper.", 4, opts);
            }
            if (bunInst.file.DataIsCompressed)
            {
                var unpackMs = new MemoryStream();
                bunInst.file.Unpack(new AssetsFileWriter(unpackMs));
                unpackMs.Position = 0;
                manager.UnloadBundleFile(bunInst);
                bunInst = manager.LoadBundleFile(unpackMs, targetPath, unpackIfPacked: false);
            }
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
                flags = (uint)(bunFile.Header.FileStreamHeader?.Flags ?? 0),
                compressionType = rawComp.ToString(),
                hasClassData,
                directoryCount = dirInfos.Count,
                directories = dirInfos.Take(2000).ToList(),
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
                .Take(60)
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
        manager.UnloadAll(true);
    }
}

static int RunDumpTypeTrees(string[] args, JsonSerializerOptions opts)
{
    if (args.Length < 3)
        return WriteError("Usage: dump-typetrees <gameDataDir> <outputJsonPath> [--classdata <classdata.tpk>] [--target <assetOrBundlePath>] [--max-files <N>] [--max-types <N>]", 2, opts);

    string dataDir = Path.GetFullPath(args[1]);
    string outputPath = Path.GetFullPath(args[2]);
    if (!Directory.Exists(dataDir))
        return WriteError($"Game data directory not found: {dataDir}", 3, opts);

    string? classDataPath = GetFlagValue(args, "--classdata");
    string? targetAsset = GetFlagValue(args, "--target");
    int maxFilesReq = GetIntFlag(args, "--max-files") ?? 5000;
    int maxTypesReq = GetIntFlag(args, "--max-types") ?? 5000;
    int maxFiles = maxFilesReq <= 0 ? 50_000 : Math.Min(maxFilesReq, 50_000);
    int maxTypes = maxTypesReq <= 0 ? 20_000 : Math.Min(maxTypesReq, 20_000);

    var manager = new AssetsManager();
    string generatorUsed = "none";
    bool hasClassData = false;
    var warnings = new List<string>();
    var skippedFiles = new List<object>();
    var dumpedTypes = new List<object>();
    MonoCecilTempGenerator? monoGenToDispose = null;
    Cpp2IlTempGenerator? cppGenToDispose = null;

    try
    {
        if (!string.IsNullOrEmpty(classDataPath) && File.Exists(classDataPath))
        {
            manager.LoadClassPackage(classDataPath);
            hasClassData = true;
        }

        string? managedDir = ResolveManagedDir(dataDir);
        if (!string.IsNullOrEmpty(managedDir))
        {
            var monoGen = new MonoCecilTempGenerator(managedDir);
            manager.MonoTempGenerator = monoGen;
            monoGenToDispose = monoGen;
            generatorUsed = "mono_cecil";
        }
        else
        {
            var il2cppFiles = ResolveIl2CppPaths(dataDir);
            if (il2cppFiles.found && !string.IsNullOrEmpty(il2cppFiles.metaPath) && !string.IsNullOrEmpty(il2cppFiles.asmPath))
            {
                var cpp2IlGen = new Cpp2IlTempGenerator(il2cppFiles.metaPath, il2cppFiles.asmPath);
                manager.MonoTempGenerator = cpp2IlGen;
                cppGenToDispose = cpp2IlGen;
                generatorUsed = "il2cpp_cpp2il";
            }
            else
            {
                warnings.Add("Neither Managed/*.dll nor IL2CPP GameAssembly/global-metadata.dat found.");
            }
        }

        string? unityVersion = null;
        var discoveredFiles = new List<string>();
        if (!string.IsNullOrEmpty(targetAsset) && File.Exists(targetAsset))
        {
            discoveredFiles.Add(Path.GetFullPath(targetAsset));
        }
        else
        {
            discoveredFiles.AddRange(DiscoverUnityResourceFiles(dataDir));
        }

        int totalDiscovered = discoveredFiles.Count;
        bool filesTruncatedByCap = totalDiscovered > maxFiles;
        var filesToScan = discoveredFiles.Take(maxFiles).ToList();
        if (filesTruncatedByCap)
        {
            warnings.Add($"Resource file scan capped at {maxFiles} of {totalDiscovered} discovered Unity file(s). Pass --max-files to expand.");
        }

        var seenTypes = new HashSet<string>(StringComparer.Ordinal);
        string fallbackGeneratorSource = generatorUsed switch
        {
            "mono_cecil" => "mono_ecmaref",
            "il2cpp_cpp2il" => "il2cpp_helper",
            _ => "external_classdb",
        };
        int filesScanned = 0;
        bool typesTruncatedByCap = false;

        foreach (var filePath in filesToScan)
        {
            if (dumpedTypes.Count >= maxTypes)
            {
                typesTruncatedByCap = true;
                break;
            }
            filesScanned++;
            try
            {
                if (LooksLikeUnityBundle(filePath))
                {
                    if (IsUnityFsLzham(filePath))
                    {
                        skippedFiles.Add(new { path = filePath, reason = "LZHAM compression is unsupported (distinct from LZMA)." });
                        warnings.Add($"Skipped {Path.GetFileName(filePath)}: LZHAM compression is unsupported.");
                        continue;
                    }
                    var bun = manager.LoadBundleFile(filePath, unpackIfPacked: true);
                    for (int i = 0; i < bun.file.BlockAndDirInfo.DirectoryInfos.Count; i++)
                    {
                        if (dumpedTypes.Count >= maxTypes)
                        {
                            typesTruncatedByCap = true;
                            break;
                        }
                        var dir = bun.file.BlockAndDirInfo.DirectoryInfos[i];
                        if ((dir.Flags & 4) == 0 && !dir.IsSerialized) continue;
                        var subInst = manager.LoadAssetsFileFromBundle(bun, i, loadDeps: false);
                        ExtractMonoBehaviourTemplates(
                            manager,
                            subInst,
                            fallbackGeneratorSource,
                            hasClassData,
                            maxTypes,
                            seenTypes,
                            dumpedTypes,
                            ref unityVersion,
                            warnings);
                    }
                }
                else
                {
                    var inst = manager.LoadAssetsFile(filePath, loadDeps: true);
                    ExtractMonoBehaviourTemplates(
                        manager,
                        inst,
                        fallbackGeneratorSource,
                        hasClassData,
                        maxTypes,
                        seenTypes,
                        dumpedTypes,
                        ref unityVersion,
                        warnings);
                }
            }
            catch (Exception ex)
            {
                string rel = Path.GetRelativePath(dataDir, filePath);
                skippedFiles.Add(new { path = rel, reason = ex.Message });
                warnings.Add($"Skipped {rel}: {ex.Message}");
            }
        }

        string? outDir = Path.GetDirectoryName(outputPath);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);

        var payload = new
        {
            unityVersion = unityVersion ?? "unknown",
            generatedBy = $"QartuUnityHelper/{HelperVersion} ({generatorUsed})",
            filesTotalDiscovered = totalDiscovered,
            filesScanned,
            filesTruncatedByCap,
            typesTruncatedByCap,
            skippedFiles,
            types = dumpedTypes,
        };
        File.WriteAllText(outputPath, JsonSerializer.Serialize(payload, opts));

        Console.WriteLine(JsonSerializer.Serialize(new
        {
            ok = true,
            generatorUsed,
            hasClassData,
            unityVersion = unityVersion ?? "unknown",
            outputPath,
            filesTotalDiscovered = totalDiscovered,
            filesScanned,
            filesTruncatedByCap,
            typesTruncatedByCap,
            skippedCount = skippedFiles.Count,
            typesDumped = dumpedTypes.Count,
            warnings,
        }, opts));
        return 0;
    }
    finally
    {
        monoGenToDispose?.Dispose();
        cppGenToDispose?.Dispose();
        manager.UnloadAll(true);
    }
}

static string? ResolveManagedDir(string startDir)
{
    var candidateRoots = new List<string> { startDir };
    var parent = Directory.GetParent(startDir)?.FullName;
    if (!string.IsNullOrEmpty(parent)) candidateRoots.Add(parent);

    foreach (var root in candidateRoots)
    {
        string directManaged = Path.Combine(root, "Managed");
        if (HasGameManagedDll(directManaged)) return directManaged;

        try
        {
            foreach (var sub in Directory.EnumerateDirectories(root, "*_Data", SearchOption.TopDirectoryOnly))
            {
                string m = Path.Combine(sub, "Managed");
                if (HasGameManagedDll(m)) return m;
            }
            string nestedData = Path.Combine(root, "Data", "Managed");
            if (HasGameManagedDll(nestedData)) return nestedData;
        }
        catch { /* ignore inaccessible dir */ }
    }
    return null;
}

static bool HasGameManagedDll(string managedDir)
{
    if (!Directory.Exists(managedDir)) return false;
    if (File.Exists(Path.Combine(managedDir, "Assembly-CSharp.dll"))) return true;
    try
    {
        return Directory.EnumerateFiles(managedDir, "*.dll", SearchOption.TopDirectoryOnly)
            .Any(f =>
            {
                string n = Path.GetFileName(f);
                return !n.StartsWith("Unity", StringComparison.OrdinalIgnoreCase) &&
                       !n.StartsWith("System.", StringComparison.OrdinalIgnoreCase) &&
                       !n.Equals("mscorlib.dll", StringComparison.OrdinalIgnoreCase) &&
                       !n.Equals("netstandard.dll", StringComparison.OrdinalIgnoreCase);
            });
    }
    catch
    {
        return false;
    }
}

static (bool found, string? metaPath, string? asmPath) ResolveIl2CppPaths(string startDir)
{
    var roots = new List<string> { startDir };
    var parent = Directory.GetParent(startDir)?.FullName;
    if (!string.IsNullOrEmpty(parent)) roots.Add(parent);

    foreach (var root in roots)
    {
        var probe = FindCpp2IlFiles.Find(root);
        if (probe.success)
        {
            return (true, probe.metaPath, probe.asmPath);
        }
    }

    // Flexible search across root + immediate *_Data/il2cpp_data/Metadata
    string? foundMeta = null;
    string? foundAsm = null;
    foreach (var root in roots)
    {
        try
        {
            if (foundMeta == null)
            {
                foundMeta = Directory.EnumerateFiles(root, "global-metadata.dat", SearchOption.AllDirectories).FirstOrDefault();
            }
            if (foundAsm == null)
            {
                string directGa = Path.Combine(root, "GameAssembly.dll");
                string directUa = Path.Combine(root, "UserAssembly.dll");
                if (File.Exists(directGa)) foundAsm = directGa;
                else if (File.Exists(directUa)) foundAsm = directUa;
            }
        }
        catch { /* ignore */ }
    }

    return (foundMeta != null && foundAsm != null, foundMeta, foundAsm);
}

static List<string> DiscoverUnityResourceFiles(string rootDir)
{
    var results = new List<string>();
    var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    var stack = new Stack<string>();
    stack.Push(rootDir);

    // Also include parent directory sibling root only if user pointed directly at Game_Data
    while (stack.Count > 0)
    {
        string cur = stack.Pop();
        string[] dirs;
        string[] files;
        try
        {
            dirs = Directory.GetDirectories(cur);
            files = Directory.GetFiles(cur);
        }
        catch
        {
            continue;
        }

        foreach (var d in dirs)
        {
            string name = Path.GetFileName(d);
            if (name.Equals("Temp", StringComparison.OrdinalIgnoreCase) ||
                name.Equals("Library", StringComparison.OrdinalIgnoreCase) ||
                name.Equals(".git", StringComparison.OrdinalIgnoreCase) ||
                name.Equals("node_modules", StringComparison.OrdinalIgnoreCase) ||
                name.Equals("MonoBleedingEdge", StringComparison.OrdinalIgnoreCase) ||
                name.Equals("il2cpp_data", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }
            stack.Push(d);
        }

        foreach (var f in files)
        {
            string fileName = Path.GetFileName(f);
            string ext = Path.GetExtension(fileName);
            string lowerRel = Path.GetRelativePath(rootDir, f).Replace('\\', '/').ToLowerInvariant();

            bool isSerialized =
                fileName.Equals("resources.assets", StringComparison.OrdinalIgnoreCase) ||
                fileName.StartsWith("sharedassets", StringComparison.OrdinalIgnoreCase) && ext.Equals(".assets", StringComparison.OrdinalIgnoreCase) ||
                ext.Equals(".assets", StringComparison.OrdinalIgnoreCase) ||
                System.Text.RegularExpressions.Regex.IsMatch(fileName, @"^level\d+$", System.Text.RegularExpressions.RegexOptions.IgnoreCase);

            bool isBundleExt =
                ext.Equals(".bundle", StringComparison.OrdinalIgnoreCase) ||
                ext.Equals(".assetbundle", StringComparison.OrdinalIgnoreCase) ||
                ext.Equals(".unity3d", StringComparison.OrdinalIgnoreCase);

            bool isAddressablesBundle =
                !isBundleExt &&
                (lowerRel.Contains("/aa/") || lowerRel.StartsWith("aa/")) &&
                !ext.Equals(".json", StringComparison.OrdinalIgnoreCase) &&
                !ext.Equals(".hash", StringComparison.OrdinalIgnoreCase) &&
                !ext.Equals(".bin", StringComparison.OrdinalIgnoreCase) &&
                LooksLikeUnityBundle(f);

            if ((isSerialized || isBundleExt || isAddressablesBundle) && seen.Add(f))
            {
                results.Add(f);
            }
        }
    }

    // Prioritize resources.assets -> sharedassets*.assets -> level* -> bundles -> other .assets
    results.Sort((a, b) =>
    {
        int Score(string p)
        {
            string n = Path.GetFileName(p).ToLowerInvariant();
            if (n == "resources.assets") return 0;
            if (n.StartsWith("sharedassets")) return 1;
            if (n.StartsWith("level")) return 2;
            if (n.EndsWith(".assets")) return 3;
            return 4;
        }
        int cmp = Score(a).CompareTo(Score(b));
        return cmp != 0 ? cmp : string.Compare(a, b, StringComparison.OrdinalIgnoreCase);
    });

    return results;
}

static void ExtractMonoBehaviourTemplates(
    AssetsManager manager,
    AssetsFileInstance assetsInst,
    string fallbackGeneratorSource,
    bool hasClassData,
    int maxTypes,
    HashSet<string> seenTypes,
    List<object> dumpedTypes,
    ref string? unityVersion,
    List<string> warnings)
{
    unityVersion ??= assetsInst.file.Metadata.UnityVersion;
    if (manager.ClassPackage != null && !string.IsNullOrEmpty(unityVersion))
    {
        try { manager.LoadClassDatabaseFromPackage(unityVersion); } catch { /* version may be absent */ }
    }

    var commonStrBytes = Array.Empty<byte>();
    var commonStrings = Array.Empty<string>();
    var refMan = manager.GetRefTypeManager(assetsInst);

    foreach (var info in assetsInst.file.GetAssetsOfType(AssetClassID.MonoBehaviour))
    {
        if (dumpedTypes.Count >= maxTypes) break;
        try
        {
            // Resolve script identity from header without needing MonoBehaviour fields yet
            var headerBf = manager.GetBaseField(assetsInst, info, AssetReadFlags.SkipMonoBehaviourFields);
            var scriptPtr = headerBf["m_Script"];
            var scriptExt = manager.GetExtAsset(assetsInst, scriptPtr);
            if (scriptExt.baseField == null) continue;
            string className = scriptExt.baseField["m_ClassName"].AsString;
            string ns = scriptExt.baseField["m_Namespace"].AsString;
            string fullName = string.IsNullOrEmpty(ns) ? className : $"{ns}.{className}";
            if (string.IsNullOrEmpty(className) || seenTypes.Contains(fullName)) continue;

            ushort scriptIndex = info.GetScriptIndex(assetsInst.file);
            var embeddedTypeTree = assetsInst.file.Metadata.TypeTreeEnabled
                ? assetsInst.file.Metadata.FindTypeTreeTypeByID(info.TypeId, scriptIndex)
                : null;

            List<TypeTreeNodeRecord> serializedNodes;
            string entrySource;
            bool complete = true;
            string? incompleteReason = null;
            bool roundTripVerified = false;

            if (embeddedTypeTree != null && embeddedTypeTree.Nodes != null && embeddedTypeTree.Nodes.Count > 0)
            {
                entrySource = "embedded_typetree";
                serializedNodes = SerializeEmbeddedTypeTreeNodes(embeddedTypeTree, commonStrBytes);
                var tplCheck = new AssetTypeTemplateField();
                tplCheck.FromTypeTree(embeddedTypeTree);
                roundTripVerified = VerifyTemplateAgainstObjectBytes(assetsInst, info, tplCheck, refMan, out string? readErr);
                if (!roundTripVerified)
                {
                    complete = false;
                    incompleteReason = readErr ?? "Embedded TypeTree object round-trip verification failed.";
                }
            }
            else
            {
                if (manager.MonoTempGenerator == null && !hasClassData)
                {
                    seenTypes.Add(fullName);
                    dumpedTypes.Add(new
                    {
                        fullName,
                        source = fallbackGeneratorSource,
                        formatVersion = assetsInst.file.Header.Version,
                        complete = false,
                        roundTripVerified = false,
                        incompleteReason = "Stripped MonoBehaviour without Mono/IL2CPP metadata generator or classdata.tpk.",
                        nodes = Array.Empty<object>(),
                    });
                    continue;
                }

                if (manager.MonoTempGenerator is Cpp2IlTempGenerator cppGen && !string.IsNullOrEmpty(unityVersion))
                {
                    try { cppGen.SetUnityVersion(new UnityVersion(unityVersion)); } catch { /* ignore */ }
                }

                var fullTemplate = manager.GetTemplateBaseField(assetsInst, info);
                if (fullTemplate == null) continue;

                SanitizeTemplateField(fullTemplate);

                // Check whether script fields were actually resolved (more than bare MonoBehaviour 4 base fields)
                int childCount = fullTemplate.Children?.Count ?? 0;
                bool onlyBaseHeaderFields = childCount <= 4 &&
                    (fullTemplate.Children?.All(c =>
                        c.Name is "m_GameObject" or "m_Enabled" or "m_Script" or "m_Name") ?? true);

                var converted = TemplateFieldToTypeTree.Convert(fullTemplate, info.TypeId, scriptIndex, commonStrings);
                serializedNodes = SerializeEmbeddedTypeTreeNodes(converted, Array.Empty<byte>());
                entrySource = manager.MonoTempGenerator != null ? fallbackGeneratorSource : "external_classdb";

                roundTripVerified = VerifyTemplateAgainstObjectBytes(assetsInst, info, fullTemplate, refMan, out string? readErr);
                if (!roundTripVerified)
                {
                    complete = false;
                    incompleteReason = readErr ?? "Template failed binary payload deserialization check.";
                }
                else if (onlyBaseHeaderFields && manager.MonoTempGenerator == null)
                {
                    complete = false;
                    incompleteReason = "Only MonoBehaviour base header fields resolved (no Mono/IL2CPP generator).";
                }
            }

            if (serializedNodes.Count == 0) continue;

            seenTypes.Add(fullName);
            dumpedTypes.Add(new
            {
                fullName,
                source = entrySource,
                formatVersion = assetsInst.file.Header.Version,
                complete,
                roundTripVerified,
                incompleteReason,
                nodes = serializedNodes,
            });
        }
        catch (Exception ex)
        {
            if (warnings.Count < 100)
                warnings.Add($"MonoBehaviour pathId={info.PathId}: {ex.Message}");
        }
    }
}

static void SanitizeTemplateField(AssetTypeTemplateField field, int depth = 0)
{
    if (depth > 48) return;
    field.Children ??= new List<AssetTypeTemplateField>();
    if (field.Version == 0) field.Version = 1;
    if (field.ValueType == AssetValueType.String && field.Children.Count == 0)
    {
        var arrayNode = new AssetTypeTemplateField
        {
            Name = "Array",
            Type = "Array",
            ValueType = AssetValueType.ByteArray,
            IsArray = true,
            IsAligned = true,
            Version = 1,
            Children = new List<AssetTypeTemplateField>
            {
                new() { Name = "size", Type = "int", ValueType = AssetValueType.Int32, HasValue = true, Version = 1, Children = new List<AssetTypeTemplateField>() },
                new() { Name = "data", Type = "char", ValueType = AssetValueType.UInt8, HasValue = true, Version = 1, Children = new List<AssetTypeTemplateField>() },
            },
        };
        field.Children.Add(arrayNode);
    }
    foreach (var child in field.Children)
    {
        SanitizeTemplateField(child, depth + 1);
    }
}

static bool VerifyTemplateAgainstObjectBytes(
    AssetsFileInstance assetsInst,
    AssetFileInfo info,
    AssetTypeTemplateField template,
    RefTypeManager refMan,
    out string? error)
{
    error = null;
    try
    {
        long absStart = info.GetAbsoluteByteOffset(assetsInst.file);
        long expectedEnd = absStart + info.ByteSize;
        lock (assetsInst.LockReader)
        {
            var reader = assetsInst.file.Reader;
            reader.Position = absStart;
            var val = template.MakeValue(reader, refMan);
            if (val == null)
            {
                error = "MakeValue returned null.";
                return false;
            }
            long consumed = reader.Position - absStart;
            if (consumed < 0 || consumed > info.ByteSize + 4)
            {
                error = $"Consumed {consumed} bytes for {info.ByteSize}-byte object.";
                return false;
            }
            long trailing = expectedEnd - reader.Position;
            if (trailing > 3)
            {
                error = $"Incomplete read: {trailing} trailing unread bytes left (expected <= 3 alignment slack).";
                return false;
            }
        }
        return true;
    }
    catch (Exception ex)
    {
        error = ex.Message;
        return false;
    }
}

static List<TypeTreeNodeRecord> SerializeEmbeddedTypeTreeNodes(TypeTreeType typeTree, byte[] commonStringBytes)
{
    var list = new List<TypeTreeNodeRecord>(typeTree.Nodes.Count);
    var strTable = typeTree.StringBufferBytes ?? Array.Empty<byte>();
    foreach (var n in typeTree.Nodes)
    {
        if (list.Count >= 8192) break;
        string typeName = ResolveTypeTreeNodeString(n.TypeStrOffset, strTable, commonStringBytes);
        string fieldName = ResolveTypeTreeNodeString(n.NameStrOffset, strTable, commonStringBytes);
        if (string.IsNullOrEmpty(typeName)) typeName = n.GetTypeString(strTable, commonStringBytes);
        if (string.IsNullOrEmpty(fieldName)) fieldName = n.GetNameString(strTable, commonStringBytes);
        list.Add(new TypeTreeNodeRecord(
            Level: n.Level,
            Type: typeName,
            Name: fieldName,
            ByteSize: n.ByteSize,
            MetaFlag: n.MetaFlags,
            TypeFlags: (int)n.TypeFlags,
            Version: n.Version,
            Index: n.Index,
            RefTypeHash: n.RefTypeHash == 0 ? null : n.RefTypeHash.ToString()
        ));
    }
    return list;
}

static string ResolveTypeTreeNodeString(uint offset, byte[] localStrings, byte[] commonStrings)
{
    bool isCommon = (offset & 0x80000000u) != 0;
    uint cleanOff = offset & 0x7FFFFFFFu;
    byte[] src = isCommon ? commonStrings : localStrings;
    if (cleanOff < src.Length)
    {
        int end = (int)cleanOff;
        while (end < src.Length && src[end] != 0) end++;
        return Encoding.UTF8.GetString(src, (int)cleanOff, end - (int)cleanOff);
    }
    if (isCommon && UnityCommonStringsHolder.Map.TryGetValue((int)cleanOff, out string? fallback))
    {
        return fallback;
    }
    return string.Empty;
}

static int RunRepackBundle(string[] args, JsonSerializerOptions opts)
{
    if (args.Length < 3)
        return WriteError("Usage: repack-bundle <inputBundlePath> <outputBundlePath> --compression <none|lz4|lzma> [--replace <nodePath>=<filePath>] [--patches <patchManifestJson>]", 2, opts);

    string inputPath = Path.GetFullPath(args[1]);
    string outputPath = Path.GetFullPath(args[2]);
    if (!File.Exists(inputPath))
        return WriteError($"Input bundle not found: {inputPath}", 3, opts);

    string compStr = (GetFlagValue(args, "--compression") ?? "lz4").ToLowerInvariant();
    if (compStr == "lzham")
    {
        return WriteError("LZHAM compression is distinct from LZMA and is not supported by AssetsTools.NET / QartuUnityHelper.", 4, opts);
    }
    AssetBundleCompressionType compType = compStr switch
    {
        "none" => AssetBundleCompressionType.None,
        "lz4" => AssetBundleCompressionType.LZ4,
        "lz4hc" => AssetBundleCompressionType.LZ4Fast,
        "lzma" => AssetBundleCompressionType.LZMA,
        _ => throw new ArgumentException($"Unsupported compression mode: {compStr}"),
    };

    var rawReplaceFlags = GetAllFlagValues(args, "--replace");
    string? patchManifestPath = GetFlagValue(args, "--patches");
    var nodeReplacements = new Dictionary<string, byte[]>(StringComparer.Ordinal);
    foreach (var rep in rawReplaceFlags)
    {
        int eq = rep.IndexOf('=');
        if (eq <= 0 || eq == rep.Length - 1)
            return WriteError($"Invalid --replace argument (expected <nodePath>=<filePath>): {rep}", 2, opts);
        string nodeName = rep[..eq];
        string srcFile = Path.GetFullPath(rep[(eq + 1)..]);
        if (!File.Exists(srcFile))
            return WriteError($"Replacement file not found for node '{nodeName}': {srcFile}", 3, opts);
        nodeReplacements[nodeName] = File.ReadAllBytes(srcFile);
    }

    PatchManifest? manifest = null;
    if (!string.IsNullOrEmpty(patchManifestPath))
    {
        if (!File.Exists(patchManifestPath))
            return WriteError($"Patch manifest not found: {patchManifestPath}", 3, opts);
        manifest = JsonSerializer.Deserialize<PatchManifest>(File.ReadAllText(patchManifestPath), new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true,
        });
    }

    var manager = new AssetsManager();
    var replacedNodes = new List<string>();
    int objectsPatched = 0;
    var expectedNodeHashes = new Dictionary<string, byte[]>(StringComparer.Ordinal);

    try
    {
        if (IsUnityFsLzham(inputPath))
        {
            return WriteError("Input bundle uses LZHAM compression, which is distinct from LZMA and not supported.", 4, opts);
        }
        var bunInst = manager.LoadBundleFile(inputPath, unpackIfPacked: true);
        var bunFile = bunInst.file;

        // Snapshot untouched nodes before patching for round-trip verification
        var originalNodeSnapshots = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        for (int i = 0; i < bunFile.BlockAndDirInfo.DirectoryInfos.Count; i++)
        {
            var d = bunFile.BlockAndDirInfo.DirectoryInfos[i];
            byte[] slice = ReadBundleDirectoryBytes(bunFile, d);
            originalNodeSnapshots[d.Name] = slice;
        }

        // Apply direct node byte replacements
        foreach (var kv in nodeReplacements)
        {
            var dir = bunFile.BlockAndDirInfo.DirectoryInfos.FirstOrDefault(d => d.Name == kv.Key);
            if (dir == null)
                return WriteError($"Bundle node '{kv.Key}' not found in {inputPath}.", 3, opts);
            dir.SetNewData(kv.Value);
            replacedNodes.Add(dir.Name);
            expectedNodeHashes[dir.Name] = kv.Value;
        }

        // Apply object-level patches inside serialized bundle nodes if provided
        if (manifest?.NodePatches != null)
        {
            foreach (var nodeKv in manifest.NodePatches)
            {
                int dirIdx = bunFile.BlockAndDirInfo.DirectoryInfos.FindIndex(d => d.Name == nodeKv.Key);
                if (dirIdx < 0)
                    return WriteError($"Patch target bundle node '{nodeKv.Key}' not found.", 3, opts);

                var assetsInst = manager.LoadAssetsFileFromBundle(bunInst, dirIdx, loadDeps: false);
                int patchedHere = ApplyObjectPatchesToAssetsFile(assetsInst.file, nodeKv.Value);
                if (patchedHere > 0)
                {
                    using var mem = new MemoryStream();
                    using (var aw = new AssetsFileWriter(mem) { Position = 0 })
                    {
                        assetsInst.file.Write(aw, 0);
                    }
                    byte[] updatedAssetsBytes = mem.ToArray();
                    bunFile.BlockAndDirInfo.DirectoryInfos[dirIdx].SetNewData(updatedAssetsBytes);
                    if (!replacedNodes.Contains(nodeKv.Key)) replacedNodes.Add(nodeKv.Key);
                    expectedNodeHashes[nodeKv.Key] = updatedAssetsBytes;
                    objectsPatched += patchedHere;
                }
            }
        }

        string? outDir = Path.GetDirectoryName(outputPath);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);

        string tempUnpackedPath = Path.Combine(Path.GetTempPath(), $"qartu_repack_tmp_{Guid.NewGuid():N}.bundle");
        try
        {
            using (var tmpFs = File.Create(tempUnpackedPath))
            using (var tmpWriter = new AssetsFileWriter(tmpFs))
            {
                bunFile.Write(tmpWriter);
            }

            if (compType == AssetBundleCompressionType.None)
            {
                File.Copy(tempUnpackedPath, outputPath, overwrite: true);
            }
            else
            {
                var repackedUncompressed = new AssetBundleFile();
                using var readFs = File.OpenRead(tempUnpackedPath);
                using var reader = new AssetsFileReader(readFs);
                repackedUncompressed.Read(reader);
                using var outFs = File.Create(outputPath);
                using var outWriter = new AssetsFileWriter(outFs);
                repackedUncompressed.Pack(outWriter, compType, blockDirAtEnd: false);
            }
        }
        finally
        {
            try { if (File.Exists(tempUnpackedPath)) File.Delete(tempUnpackedPath); } catch { /* ignore */ }
        }

        // Round-trip verify written bundle with fresh AssetsManager
        var verifyManager = new AssetsManager();
        bool untouchedNodesVerified = true;
        bool replacedNodesVerified = true;
        int verifyDirCount;
        try
        {
            var verifyBun = verifyManager.LoadBundleFile(outputPath, unpackIfPacked: true);
            verifyDirCount = verifyBun.file.BlockAndDirInfo.DirectoryInfos.Count;
            if (verifyDirCount != originalNodeSnapshots.Count)
            {
                untouchedNodesVerified = false;
            }
            else
            {
                foreach (var d in verifyBun.file.BlockAndDirInfo.DirectoryInfos)
                {
                    byte[] actual = ReadBundleDirectoryBytes(verifyBun.file, d);
                    if (expectedNodeHashes.TryGetValue(d.Name, out byte[]? expectedReplaced))
                    {
                        if (!actual.AsSpan().SequenceEqual(expectedReplaced))
                        {
                            replacedNodesVerified = false;
                        }
                    }
                    else if (originalNodeSnapshots.TryGetValue(d.Name, out byte[]? origBytes))
                    {
                        if (!actual.AsSpan().SequenceEqual(origBytes))
                        {
                            untouchedNodesVerified = false;
                        }
                    }
                }
            }
        }
        finally
        {
            verifyManager.UnloadAll(true);
        }

        bool verified = untouchedNodesVerified && replacedNodesVerified;
        if (!verified)
        {
            return WriteError("Bundle repack verification failed: node integrity mismatch after re-opening output.", 5, opts);
        }

        Console.WriteLine(JsonSerializer.Serialize(new
        {
            ok = true,
            verified,
            inputPath,
            outputPath,
            compression = compStr,
            directoryCount = verifyDirCount,
            replacedNodes,
            objectsPatched,
            untouchedNodesVerified,
            replacedNodesVerified,
            outputBytes = new FileInfo(outputPath).Length,
        }, opts));
        return 0;
    }
    finally
    {
        manager.UnloadAll(true);
    }
}

static int RunPatchAssets(string[] args, JsonSerializerOptions opts)
{
    if (args.Length < 3)
        return WriteError("Usage: patch-assets <inputAssetsPath> <outputAssetsPath> --patches <patchManifestJson>", 2, opts);

    string inputPath = Path.GetFullPath(args[1]);
    string outputPath = Path.GetFullPath(args[2]);
    string? patchManifestPath = GetFlagValue(args, "--patches");
    if (!File.Exists(inputPath))
        return WriteError($"Input assets file not found: {inputPath}", 3, opts);
    if (string.IsNullOrEmpty(patchManifestPath) || !File.Exists(patchManifestPath))
        return WriteError("Missing or invalid --patches manifest file.", 3, opts);

    var manifest = JsonSerializer.Deserialize<PatchManifest>(File.ReadAllText(patchManifestPath), new JsonSerializerOptions
    {
        PropertyNameCaseInsensitive = true,
    });
    if (manifest?.Objects == null || manifest.Objects.Count == 0)
        return WriteError("Patch manifest contains no object patches.", 2, opts);

    var manager = new AssetsManager();
    try
    {
        var inst = manager.LoadAssetsFile(inputPath, loadDeps: false);
        var file = inst.file;

        var origObjectBytes = new Dictionary<long, byte[]>();
        foreach (var info in file.AssetInfos)
        {
            long abs = info.GetAbsoluteByteOffset(file);
            file.Reader.Position = abs;
            origObjectBytes[info.PathId] = file.Reader.ReadBytes((int)info.ByteSize);
        }

        int patchedCount = ApplyObjectPatchesToAssetsFile(file, new NodePatchSet { Objects = manifest.Objects });
        string? outDir = Path.GetDirectoryName(outputPath);
        if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);

        using (var outFs = File.Create(outputPath))
        using (var writer = new AssetsFileWriter(outFs))
        {
            file.Write(writer, 0);
        }

        var verifyMgr = new AssetsManager();
        bool untouchedVerified = true;
        bool patchedVerified = true;
        int finalObjectCount;
        try
        {
            var verifyInst = verifyMgr.LoadAssetsFile(outputPath, loadDeps: false);
            var vFile = verifyInst.file;
            finalObjectCount = vFile.AssetInfos.Count;
            if (finalObjectCount != origObjectBytes.Count) untouchedVerified = false;

            foreach (var vInfo in vFile.AssetInfos)
            {
                string key = vInfo.PathId.ToString();
                long abs = vInfo.GetAbsoluteByteOffset(vFile);
                vFile.Reader.Position = abs;
                byte[] actual = vFile.Reader.ReadBytes((int)vInfo.ByteSize);
                if (manifest.Objects.TryGetValue(key, out var patchSpec))
                {
                    if (patchSpec.RawBase64 != null)
                    {
                        byte[] exp = Convert.FromBase64String(patchSpec.RawBase64);
                        if (!actual.AsSpan().SequenceEqual(exp)) patchedVerified = false;
                    }
                    else if (patchSpec.TextUtf8 != null)
                    {
                        byte[] utf8 = Encoding.UTF8.GetBytes(patchSpec.TextUtf8);
                        if (actual.AsSpan().IndexOf(utf8) < 0) patchedVerified = false;
                    }
                }
                else if (origObjectBytes.TryGetValue(vInfo.PathId, out var origSlice))
                {
                    if (!actual.AsSpan().SequenceEqual(origSlice)) untouchedVerified = false;
                }
            }
        }
        finally
        {
            verifyMgr.UnloadAll(true);
        }

        if (!untouchedVerified || !patchedVerified)
        {
            return WriteError("SerializedFile patch verification failed after re-opening output.", 5, opts);
        }

        Console.WriteLine(JsonSerializer.Serialize(new
        {
            ok = true,
            verified = true,
            inputPath,
            outputPath,
            objectCount = finalObjectCount,
            objectsPatched = patchedCount,
            untouchedObjectsVerified = untouchedVerified,
            patchedObjectsVerified = patchedVerified,
            outputBytes = new FileInfo(outputPath).Length,
        }, opts));
        return 0;
    }
    finally
    {
        manager.UnloadAll(true);
    }
}

static int ApplyObjectPatchesToAssetsFile(AssetsFile file, NodePatchSet patchSet)
{
    if (patchSet.Objects == null) return 0;
    int patched = 0;
    foreach (var kv in patchSet.Objects)
    {
        if (!long.TryParse(kv.Key, out long pathId)) continue;
        var info = file.Metadata.GetAssetInfo(pathId);
        if (info == null) continue;

        if (!string.IsNullOrEmpty(kv.Value.RawBase64))
        {
            info.SetNewData(Convert.FromBase64String(kv.Value.RawBase64));
            patched++;
        }
        else if (kv.Value.TextUtf8 != null)
        {
            string name = kv.Value.TextAssetName ?? ReadAlignedName(file, info) ?? $"TextAsset_{pathId}";
            byte[] nameBytes = Encoding.UTF8.GetBytes(name);
            byte[] scriptBytes = Encoding.UTF8.GetBytes(kv.Value.TextUtf8);
            bool littleEndian = !file.Header.Endianness;

            using var ms = new MemoryStream();
            using var bw = new AssetsFileWriter(ms) { BigEndian = !littleEndian };
            bw.Write(nameBytes.Length);
            bw.Write(nameBytes);
            bw.Align();
            bw.Write(scriptBytes.Length);
            bw.Write(scriptBytes);
            bw.Align();
            info.SetNewData(ms.ToArray());
            patched++;
        }
    }
    return patched;
}

static string? ReadAlignedName(AssetsFile file, AssetFileInfo info)
{
    try
    {
        long abs = info.GetAbsoluteByteOffset(file);
        file.Reader.Position = abs;
        return file.Reader.ReadCountStringInt32();
    }
    catch
    {
        return null;
    }
}

static byte[] ReadBundleDirectoryBytes(AssetBundleFile bunFile, AssetBundleDirectoryInfo dir)
{
    if (dir.Replacer != null)
    {
        using var ms = new MemoryStream();
        using var w = new AssetsFileWriter(ms);
        dir.Replacer.Write(w, true);
        return ms.ToArray();
    }
    byte[] buf = new byte[dir.DecompressedSize];
    lock (bunFile.DataReader)
    {
        bunFile.DataReader.Position = dir.Offset;
        int read = bunFile.DataReader.Read(buf, 0, buf.Length);
        if (read != buf.Length) Array.Resize(ref buf, read);
    }
    return buf;
}

static bool LooksLikeUnityBundle(string path)
{
    using var fs = File.OpenRead(path);
    Span<byte> buf = stackalloc byte[8];
    int read = fs.Read(buf);
    if (read < 8) return false;
    string head = Encoding.ASCII.GetString(buf[..read]);
    return head.StartsWith("UnityFS") || head.StartsWith("UnityRaw") || head.StartsWith("UnityWeb");
}

static bool IsUnityFsLzham(string path)
{
    try
    {
        using var fs = File.OpenRead(path);
        Span<byte> buf = stackalloc byte[256];
        int read = fs.Read(buf);
        if (read < 28) return false;
        if (!buf[..8].SequenceEqual("UnityFS\0"u8)) return false;
        int pos = 8 + 4; // formatVersion
        // playerVersion cstring
        while (pos < read && buf[pos] != 0) pos++;
        pos++;
        // engineVersion cstring
        while (pos < read && buf[pos] != 0) pos++;
        pos++;
        // int64 size + uint32 compressedBlocksInfoSize + uint32 uncompressedBlocksInfoSize
        pos += 16;
        if (pos + 4 > read) return false;
        uint flags = ((uint)buf[pos] << 24) | ((uint)buf[pos + 1] << 16) | ((uint)buf[pos + 2] << 8) | buf[pos + 3];
        return (flags & 0x3fu) == 4u;
    }
    catch
    {
        return false;
    }
}
}

record TypeTreeNodeRecord(
    int Level,
    string Type,
    string Name,
    int ByteSize,
    uint MetaFlag,
    int TypeFlags,
    ushort Version,
    uint Index,
    string? RefTypeHash);

sealed class ObjectPatchSpec
{
    public string? RawBase64 { get; set; }
    public string? TextUtf8 { get; set; }
    public string? TextAssetName { get; set; }
}

sealed class NodePatchSet
{
    public Dictionary<string, ObjectPatchSpec>? Objects { get; set; }
}

sealed class PatchManifest
{
    public Dictionary<string, ObjectPatchSpec>? Objects { get; set; }
    public Dictionary<string, NodePatchSet>? NodePatches { get; set; }
}

static class UnityCommonStringsHolder
{
    public static readonly Dictionary<int, string> Map = new()
    {
        [0] = "AABB", [5] = "AnimationClip", [19] = "AnimationCurve", [34] = "AnimationState",
        [49] = "Array", [55] = "Base", [60] = "BitField", [69] = "bitset",
        [76] = "bool", [81] = "char", [86] = "ColorRGBA", [96] = "Component",
        [106] = "data", [111] = "deque", [117] = "double", [124] = "dynamic_array",
        [138] = "FastPropertyName", [155] = "first", [161] = "float", [167] = "Font",
        [172] = "GameObject", [183] = "Generic Mono", [196] = "GradientNEW", [208] = "GUID",
        [213] = "GUIStyle", [222] = "int", [226] = "list", [231] = "long long",
        [241] = "map", [245] = "Matrix4x4f", [256] = "MdFour", [263] = "MonoBehaviour",
        [277] = "MonoScript", [288] = "m_ByteSize", [299] = "m_Curve", [307] = "m_EditorClassIdentifier",
        [331] = "m_EditorHideFlags", [349] = "m_Enabled", [359] = "m_ExtensionPtr", [374] = "m_GameObject",
        [387] = "m_Index", [395] = "m_IsArray", [405] = "m_IsStatic", [416] = "m_MetaFlag",
        [427] = "m_Name", [434] = "m_ObjectHideFlags", [452] = "m_PrefabInternal", [469] = "m_PrefabParentObject",
        [490] = "m_Script", [499] = "m_StaticEditorFlags", [519] = "m_Type", [526] = "m_Version",
        [536] = "Object", [543] = "pair", [548] = "PPtr<Component>", [564] = "PPtr<GameObject>",
        [581] = "PPtr<Material>", [596] = "PPtr<MonoBehaviour>", [616] = "PPtr<MonoScript>", [633] = "PPtr<Object>",
        [646] = "PPtr<Prefab>", [659] = "PPtr<Sprite>", [672] = "PPtr<TextAsset>", [688] = "PPtr<Texture>",
        [702] = "PPtr<Texture2D>", [718] = "PPtr<Transform>", [734] = "Prefab", [741] = "Quaternionf",
        [753] = "Rectf", [760] = "RectInt", [768] = "RectOffset", [779] = "second",
        [786] = "set", [790] = "short", [796] = "SInt16", [803] = "SInt32",
        [810] = "SInt64", [817] = "SInt8", [823] = "staticvector", [836] = "string",
        [843] = "TextAsset", [853] = "TextMesh", [862] = "Texture", [870] = "Texture2D",
        [880] = "Transform", [890] = "TypelessData", [903] = "UInt16", [910] = "UInt32",
        [917] = "UInt64", [924] = "UInt8", [930] = "unsigned int", [943] = "unsigned long long",
        [962] = "unsigned short", [977] = "vector", [984] = "Vector2f", [993] = "Vector3f",
        [1002] = "Vector4f", [1011] = "m_ScriptingClassIdentifier", [1038] = "Gradient",
        [1047] = "Type*", [1053] = "int2_storage", [1066] = "int3_storage", [1079] = "BoundsInt",
        [1089] = "m_CorrespondingSourceObject", [1117] = "m_PrefabInstance", [1134] = "m_PrefabAsset",
        [1148] = "FileSize", [1157] = "Hash128",
    };
}
