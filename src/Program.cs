using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace JingXingPanel;

internal static class Probe
{
    public static bool Tcp(int port, int timeoutMs = 350)
    {
        if (port <= 0) return false;
        try
        {
            using var c = new TcpClient();
            var t = c.ConnectAsync(IPAddress.Loopback, port);
            return t.Wait(timeoutMs) && c.Connected;
        }
        catch { return false; }
    }

    public static async Task<bool> TcpAsync(int port, int timeoutMs = 250)
    {
        if (port <= 0) return false;
        try
        {
            using var c = new TcpClient();
            using var cts = new CancellationTokenSource(timeoutMs);
            await c.ConnectAsync(IPAddress.Loopback, port, cts.Token).ConfigureAwait(false);
            return c.Connected;
        }
        catch { return false; }
    }

    public static string ReadSystemAccentHex()
    {
        try
        {
            var v = Microsoft.Win32.Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\DWM", "AccentColor", null);
            if (v == null) return "#6750a4";
            uint abgr = v is int iv ? unchecked((uint)iv) : Convert.ToUInt32(v);
            byte r = (byte)(abgr & 0xFF);
            byte g = (byte)((abgr >> 8) & 0xFF);
            byte b = (byte)((abgr >> 16) & 0xFF);
            return $"#{r:x2}{g:x2}{b:x2}";
        }
        catch { return "#6750a4"; }
    }

    public static double ToDouble(JsonNode n)
    {
        if (n == null) return 0;
        try
        {
            if (n is JsonValue v)
            {
                if (v.TryGetValue<double>(out var d)) return d;
                if (v.TryGetValue<long>(out var l)) return l;
                if (v.TryGetValue<string>(out var s) && double.TryParse(s, out var p2)) return p2;
            }
        }
        catch { }
        try { return double.TryParse(n.ToString(), out var x) ? x : 0; } catch { return 0; }
    }

    public static long ToLong(JsonNode n)
    {
        if (n == null) return 0;
        try
        {
            if (n is JsonValue v)
            {
                if (v.TryGetValue<long>(out var l)) return l;
                if (v.TryGetValue<double>(out var d)) return (long)d;
                if (v.TryGetValue<string>(out var s) && long.TryParse(s, out var p)) return p;
            }
        }
        catch { }
        try { return long.TryParse(n.ToString(), out var x) ? x : 0; } catch { return 0; }
    }

    public static JsonNode ReadJson(string path)
    {
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) return null;
        try { return JsonNode.Parse(File.ReadAllText(path, Encoding.UTF8)); }
        catch { return null; }
    }

    public static string HttpGet(string url, int timeoutMs = 1200)
    {
        try
        {
            using var h = new HttpClient { Timeout = TimeSpan.FromMilliseconds(timeoutMs) };
            return h.GetStringAsync(url).GetAwaiter().GetResult();
        }
        catch { return null; }
    }

    public static long DirCountToday(string dir)
    {
        if (string.IsNullOrWhiteSpace(dir) || !Directory.Exists(dir)) return 0;
        try
        {
            var stamp = DateTime.Now.ToString("yyyyMMdd");
            return Directory.EnumerateFiles(dir, "*" + stamp + "*").Count();
        }
        catch { return 0; }
    }

    private static readonly object _turnsLock = new();
    private static string _turnsPath = "";
    private static DateTime _turnsDay = DateTime.MinValue;
    private static long _turnsOffset;
    private static long _turnsCount;

    public static long CountTodayTurns(string stateDir)
    {
        if (string.IsNullOrWhiteSpace(stateDir)) return 0;
        try
        {
            var path = Path.Combine(stateDir, "token-usage.jsonl");
            if (!File.Exists(path)) return 0;
            lock (_turnsLock)
            {
                var today = DateTime.Today;
                var len = new FileInfo(path).Length;
                if (!_turnsPath.Equals(path, StringComparison.OrdinalIgnoreCase) || _turnsDay != today || len < _turnsOffset)
                {
                    _turnsPath = path;
                    _turnsDay = today;
                    _turnsOffset = 0;
                    _turnsCount = 0;
                }
                if (len == _turnsOffset) return _turnsCount;

                var start = new DateTimeOffset(today).ToUnixTimeMilliseconds();
                using var fs3 = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                if (fs3.Length < _turnsOffset)
                {
                    _turnsOffset = 0;
                    _turnsCount = 0;
                }
                long remaining = fs3.Length - _turnsOffset;
                if (remaining <= 0) return _turnsCount;

                fs3.Seek(_turnsOffset, SeekOrigin.Begin);
                int toRead = (int)Math.Min(remaining, 32 * 1024 * 1024);
                var buf = new byte[toRead];
                int read = 0;
                while (read < toRead)
                {
                    int r = fs3.Read(buf, read, toRead - read);
                    if (r <= 0) break;
                    read += r;
                }
                if (read <= 0) return _turnsCount;

                int lastNl = Array.LastIndexOf(buf, (byte)'\n', read - 1);
                if (lastNl < 0) return _turnsCount;

                var chunk = Encoding.UTF8.GetString(buf, 0, lastNl + 1);
                _turnsOffset += lastNl + 1;
                foreach (var line in chunk.Split('\n'))
                {
                    if (!line.Contains("\"k\":\"turn\"")) continue;
                    var i = line.IndexOf("\"t\":");
                    if (i < 0) continue;
                    var j = i + 4;
                    var end = j;
                    while (end < line.Length && (char.IsDigit(line[end]) || line[end] == '-')) end++;
                    if (long.TryParse(line.Substring(j, end - j), out var ts) && ts >= start) _turnsCount++;
                }
                return _turnsCount;
            }
        }
        catch { return 0; }
    }

    public static string RunCmd(string args)
    {
        try
        {
            var psi = new ProcessStartInfo("cmd.exe", "/c " + args)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                StandardOutputEncoding = Encoding.UTF8,
            };
            using var p = Process.Start(psi);
            var s = p.StandardOutput.ReadToEnd();
            p.WaitForExit(3000);
            return s;
        }
        catch { return ""; }
    }

    private static int _cachedBridgePid;
    private static int _cachedBridgePort;
    private static DateTime _cachedBridgeStart;

    public static void ResetCache()
    {
        _cachedBridgePid = 0;
        _cachedBridgePort = 0;
    }

    public static JsonObject ResolveFeatureFlags(AppConfig cfg, DetectReport rep, bool comfyUp, bool ttsUp, bool sleepPresent)
    {
        bool Resolve(string mode, bool autoCond) => mode switch
        {
            "show" => true,
            "hide" => false,
            _ => autoCond,
        };

        return new JsonObject
        {
            ["comfyui"] = Resolve(cfg.Features.Comfyui, rep.ComfyConfigured || comfyUp),
            ["tts"] = Resolve(cfg.Features.Tts, rep.TtsConfigured || ttsUp),
            ["sleep"] = Resolve(cfg.Features.Sleep, sleepPresent || rep.SleepFileValid),
            ["backup"] = Resolve(cfg.Features.Backup, !string.IsNullOrWhiteSpace(cfg.BackupScript) && File.Exists(cfg.BackupScript)),
        };
    }

    public static string BuildStatus()
    {
        var cfg = ConfigStore.Current;
        var rep = ConfigStore.LastReport;
        var stateDir = cfg.StateDir;
        var ownerKey = cfg.OwnerKey;

        var o = new JsonObject();
        o["ts"] = DateTimeOffset.Now.ToUnixTimeMilliseconds();
        o["systemAccent"] = ReadSystemAccentHex();
        o["meta"] = new JsonObject
        {
            ["appName"] = cfg.AppName,
            ["companionName"] = cfg.CompanionName,
            ["configured"] = cfg.HasValidBridge,
        };
        o["ports"] = new JsonObject
        {
            ["bridge"] = cfg.Ports.Bridge,
            ["dsh"] = cfg.Ports.Dsh,
            ["snowluma"] = cfg.Ports.Snowluma,
            ["snowlumaWeb"] = cfg.Ports.SnowlumaWeb,
            ["tts"] = cfg.Ports.Tts,
            ["comfyui"] = cfg.Ports.Comfyui,
        };

        var mode = string.IsNullOrEmpty(stateDir) ? null : ReadJson(Path.Combine(stateDir, "mode.json"));
        var nr = string.IsNullOrEmpty(stateDir) ? null : ReadJson(Path.Combine(stateDir, "night-rhythm.json"));
        var hb = string.IsNullOrEmpty(stateDir) ? null : ReadJson(Path.Combine(stateDir, "bridge-heartbeat.json"));
        var aff = string.IsNullOrEmpty(stateDir) ? null : ReadJson(Path.Combine(stateDir, "affinity.json"));

        var tBridge = TcpAsync(cfg.Ports.Bridge);
        var tDsh = TcpAsync(cfg.Ports.Dsh);
        var tSl1 = TcpAsync(cfg.Ports.Snowluma);
        var tSl2 = TcpAsync(cfg.Ports.SnowlumaWeb);
        var tTts = cfg.Features.Tts == "hide" ? Task.FromResult(false) : TcpAsync(cfg.Ports.Tts);
        var tComfy = cfg.Features.Comfyui == "hide" ? Task.FromResult(false) : TcpAsync(cfg.Ports.Comfyui);
        Task.WhenAll(tBridge, tDsh, tSl1, tSl2, tTts, tComfy).GetAwaiter().GetResult();

        bool bridgeUp = tBridge.Result;
        bool comfyUp = tComfy.Result;
        bool ttsUp = tTts.Result;

        o["bridge"] = new JsonObject { ["up"] = bridgeUp, ["port"] = cfg.Ports.Bridge };
        if (hb != null)
        {
            var at = ToLong(hb["at"] ?? hb["ts"] ?? hb["updatedAt"]);
            if (at > 0) o["bridge"]["beatAgoSec"] = Math.Max(0, (DateTimeOffset.Now.ToUnixTimeMilliseconds() - at) / 1000);
        }

        o["dsh"] = new JsonObject { ["up"] = tDsh.Result, ["port"] = cfg.Ports.Dsh };
        o["snowluma"] = new JsonObject { ["up"] = tSl1.Result || tSl2.Result, ["port"] = cfg.Ports.Snowluma, ["webPort"] = cfg.Ports.SnowlumaWeb };
        o["tts"] = new JsonObject { ["up"] = ttsUp, ["port"] = cfg.Ports.Tts };

        var comfy = new JsonObject { ["up"] = comfyUp, ["port"] = cfg.Ports.Comfyui };
        if (comfyUp && cfg.Features.Comfyui != "hide")
        {
            var stats = HttpGet($"http://127.0.0.1:{cfg.Ports.Comfyui}/system_stats");
            if (stats != null)
            {
                try
                {
                    var j = JsonNode.Parse(stats);
                    var d = j?["devices"]?[0];
                    if (d != null)
                    {
                        var tot = ToLong(d["vram_total"]);
                        var free = ToLong(d["vram_free"]);
                        comfy["vramTotalGB"] = Math.Round(tot / 1073741824.0, 1);
                        comfy["vramUsedGB"] = Math.Round((tot - free) / 1073741824.0, 1);
                    }
                }
                catch { }
            }
            var q = HttpGet($"http://127.0.0.1:{cfg.Ports.Comfyui}/queue");
            if (q != null)
            {
                try
                {
                    var j = JsonNode.Parse(q);
                    var run = (j?["queue_running"] as JsonArray)?.Count ?? 0;
                    var pend = (j?["queue_pending"] as JsonArray)?.Count ?? 0;
                    comfy["queue"] = run + pend;
                }
                catch { }
            }
        }
        o["comfy"] = comfy;

        o["mode"] = (string)(mode?["mode"] ?? (cfg.HasValidBridge ? "unknown" : "unconfigured"));
        long lastActivityAt = 0;
        var bridgeCfg = string.IsNullOrEmpty(cfg.BridgeDir) ? null : ReadJson(Path.Combine(cfg.BridgeDir, "config.json"));
        JsonNode sv2 = null;
        if (!string.IsNullOrEmpty(stateDir))
        {
            sv2 = ReadJson(Path.Combine(stateDir, "social-v2.json"));
            if (!string.IsNullOrEmpty(ownerKey))
            {
                try
                {
                    var cv = sv2?["conversations"]?[ownerKey];
                    lastActivityAt = Math.Max(ToLong(cv?["lastIncomingAt"]), ToLong(cv?["lastAiReplyAt"]));
                    if (lastActivityAt > 0)
                        o["activityAgoMin"] = Math.Max(0, (DateTimeOffset.Now.ToUnixTimeMilliseconds() - lastActivityAt) / 60000);
                }
                catch { }
            }
        }

        bool sleepPresent = nr?["nightPlan"]?["atMs"] != null;
        if (cfg.Features.Sleep != "hide" && nr?["nightPlan"] is JsonNode plan && plan["atMs"] != null)
        {
            var bedMeanMin = 25 * 60;
            try
            {
                var v = bridgeCfg?["socialV2"]?["nightRhythm"]?["bedMeanMinutes"];
                if (v != null) { var m = ToLong(v); if (m > 0 && m < 24 * 60) bedMeanMin = (int)m; }
            }
            catch { }
            var nowMs2 = DateTimeOffset.Now.ToUnixTimeMilliseconds();
            long nextBed = 0;
            string bedSource = "baseline";
            {
                var d = DateTime.Today.AddMinutes(bedMeanMin);
                if (d <= DateTime.Now) d = d.AddDays(1);
                nextBed = new DateTimeOffset(d).ToUnixTimeMilliseconds();
            }
            try
            {
                var planAt = ToLong(plan["atMs"]);
                if (planAt > nowMs2) { nextBed = planAt; bedSource = "plan"; }
            }
            catch { }

            var bed = ToLong(plan["atMs"]);
            var baseBed = ToLong(plan["baseAt"]) > 0 ? ToLong(plan["baseAt"]) : bed;
            var wake = ToLong(plan["wakeAt"]);
            var now = DateTimeOffset.Now.ToUnixTimeMilliseconds();
            var inWindow = now >= bed && (wake == 0 || now < wake);
            var quietMin = lastActivityAt > 0 ? (now - lastActivityAt) / 60000 : 999;
            var planFired = plan["fired"] != null && (bool)plan["fired"];
            var sleepWindowOn = planFired && (wake == 0 || now < wake);
            long napUntil = 0, debtReal = 0;
            try
            {
                var rest = ReadJson(Path.Combine(stateDir, "rest.json"));
                napUntil = ToLong(rest?["napUntil"]);
                debtReal = ToLong(rest?["sleepDebtMin"]);
            }
            catch { }
            var napping = napUntil > now;
            var asleep = napping || sleepWindowOn || (inWindow && quietMin > 15);
            var remainMin = asleep ? Math.Max(0, (wake - now) / 60000) : Math.Max(0, (nextBed - now) / 60000);
            o["sleep"] = new JsonObject
            {
                ["bedAt"] = bed,
                ["baseBedAt"] = baseBed,
                ["wakeAt"] = wake,
                ["asleep"] = asleep,
                ["napping"] = napping,
                ["napUntil"] = napUntil,
                ["phase"] = asleep ? "asleep" : "awake",
                ["remainMin"] = remainMin,
                ["nextBedAt"] = nextBed,
                ["bedSource"] = bedSource,
                ["kind"] = (string)(plan["kind"] ?? "normal"),
                ["debtMin"] = debtReal > 0 ? debtReal : (asleep ? 0 : (now < wake || wake == 0 ? Math.Max(0, (now - bed) / 60000) : 0)),
            };

            try
            {
                var napCfg = bridgeCfg?["socialV2"]?["nap"];
                var debtThreshold = napCfg?["debtThresholdMin"] != null ? ToLong(napCfg["debtThresholdMin"]) : 60;
                var chancePct = napCfg?["chance"] != null ? (int)Math.Round(ToDouble(napCfg["chance"]) * 100) : 35;
                var startH = napCfg?["startHour"] != null ? ToLong(napCfg["startHour"]) : 12;
                var endH = napCfg?["endHour"] != null ? ToLong(napCfg["endHour"]) : 17;
                var hourNow = DateTime.Now.Hour;
                var inWin = hourNow >= startH && hourNow < endH;
                var debtShown = ToLong(o["sleep"]?["debtMin"]);
                o["nap"] = new JsonObject
                {
                    ["inWindow"] = inWin,
                    ["chancePct"] = inWin && debtShown >= debtThreshold ? chancePct : 0,
                    ["debtThresholdMin"] = debtThreshold,
                    ["startHour"] = startH,
                    ["endHour"] = endH,
                };
            }
            catch { }
        }

        if (aff != null) o["affinity"] = aff.DeepClone();
        o["todayDraws"] = DirCountToday(cfg.GalleryDir);

        if (!bridgeUp)
        {
            _cachedBridgePid = 0;
        }
        else
        {
            try
            {
                bool hit = false;
                if (_cachedBridgePid > 0 && _cachedBridgePort == cfg.Ports.Bridge)
                {
                    try
                    {
                        using var bp = Process.GetProcessById(_cachedBridgePid);
                        if (!bp.HasExited)
                        {
                            o["bridgeUptimeMin"] = Math.Max(0, (int)(DateTime.Now - _cachedBridgeStart).TotalMinutes);
                            o["bridgeStartMs"] = new DateTimeOffset(_cachedBridgeStart).ToUnixTimeMilliseconds();
                            hit = true;
                        }
                    }
                    catch { _cachedBridgePid = 0; }
                }
                if (!hit)
                {
                    var pidTxt = RunCmd($"netstat -ano | findstr :{cfg.Ports.Bridge}");
                    var pidStr = pidTxt.Split('\n').FirstOrDefault(l => l.Contains("LISTENING"))?.Split(' ', StringSplitOptions.RemoveEmptyEntries).LastOrDefault();
                    if (int.TryParse(pidStr, out var bpid))
                    {
                        using var bp = Process.GetProcessById(bpid);
                        _cachedBridgePid = bpid;
                        _cachedBridgePort = cfg.Ports.Bridge;
                        _cachedBridgeStart = bp.StartTime;
                        o["bridgeUptimeMin"] = Math.Max(0, (int)(DateTime.Now - _cachedBridgeStart).TotalMinutes);
                        o["bridgeStartMs"] = new DateTimeOffset(_cachedBridgeStart).ToUnixTimeMilliseconds();
                    }
                }
            }
            catch { _cachedBridgePid = 0; }
        }

        if (sv2 != null && !string.IsNullOrEmpty(ownerKey))
        {
            try
            {
                var conv = sv2["conversations"]?[ownerKey];
                var lastAt = ToLong(conv?["lastIncomingAt"] ?? conv?["lastAiReplyAt"]);
                if (lastAt > 0) o["lastTalkAgoMin"] = Math.Max(0, (DateTimeOffset.Now.ToUnixTimeMilliseconds() - lastAt) / 60000);
            }
            catch { }
        }

        o["todayTurns"] = CountTodayTurns(stateDir);
        if (aff != null && !string.IsNullOrWhiteSpace(cfg.OwnerQQ))
        {
            try
            {
                var mine = aff[cfg.OwnerQQ];
                if (mine != null) o["affinityScore"] = ToLong(mine["score"]);
            }
            catch { }
        }
        o["features"] = ResolveFeatureFlags(cfg, rep, comfyUp, ttsUp, sleepPresent);
        o["memMB"] = Math.Round(GC.GetTotalMemory(false) / 1048576.0, 1);
        return o.ToJsonString();
    }

    public static IEnumerable<string> ReadLinesSafe(string path)
    {
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) yield break;
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var sr = new StreamReader(fs, Encoding.UTF8);
        string line;
        while ((line = sr.ReadLine()) != null) yield return line;
    }

    public static string BuildSchedule()
    {
        var cfg = ConfigStore.Current;
        var stateDir = cfg.StateDir;
        var nowMs = DateTimeOffset.Now.ToUnixTimeMilliseconds();
        var minPastMs = nowMs - 30L * 86400_000L;
        var maxFutureMs = nowMs + 60L * 86400_000L;
        var ownerKey = string.IsNullOrWhiteSpace(cfg.OwnerQQ) ? "" : ("private:" + cfg.OwnerQQ.Trim());

        var todosArr = new JsonArray();
        var actArr = new JsonArray();
        var sleepArr = new JsonArray();
        JsonObject outfitObj = null;
        bool hasActivityLog = false;
        long sleepDebtMin = 0;

        if (!string.IsNullOrEmpty(stateDir) && Directory.Exists(stateDir))
        {
            // 1. todos.json
            try
            {
                if (ReadJson(Path.Combine(stateDir, "todos.json")) is JsonArray rawTodos)
                {
                    var todoList = new List<(long AtMs, JsonObject Obj)>();
                    foreach (var item in rawTodos)
                    {
                        if (item is not JsonObject obj) continue;
                        var text = (obj["text"]?.ToString() ?? "").Trim();
                        var atMs = ToLong(obj["atMs"]);
                        if (string.IsNullOrEmpty(text) || atMs <= 0) continue;
                        if (atMs < minPastMs || atMs > maxFutureMs) continue;
                        todoList.Add((atMs, new JsonObject
                        {
                            ["id"] = obj["id"]?.ToString() ?? "",
                            ["text"] = text,
                            ["atMs"] = atMs,
                            ["done"] = obj["done"]?.GetValue<bool>() ?? false,
                            ["fired"] = obj["fired"]?.GetValue<bool>() ?? false,
                            ["wakeMe"] = obj["wakeMe"]?.GetValue<bool>() ?? false,
                            ["createdAt"] = ToLong(obj["createdAt"]),
                            ["doneAt"] = ToLong(obj["doneAt"]),
                        }));
                    }
                    todoList.Sort((a, b) => a.AtMs.CompareTo(b.AtMs));
                    if (todoList.Count > 250) todoList.RemoveRange(0, todoList.Count - 250);
                    foreach (var t in todoList) todosArr.Add(t.Obj);
                }
            }
            catch { }

            // 2. activity-log.jsonl
            var actList = new List<(long StartMs, JsonObject Obj)>();
            var actLogPath = Path.Combine(stateDir, "activity-log.jsonl");
            hasActivityLog = File.Exists(actLogPath);
            if (hasActivityLog)
            {
                try
                {
                    foreach (var line in ReadLinesSafe(actLogPath))
                    {
                        if (string.IsNullOrWhiteSpace(line)) continue;
                        try
                        {
                            if (JsonNode.Parse(line) is not JsonObject j) continue;
                            var stMs = ToLong(j["startedAt"]);
                            var edMs = ToLong(j["endedAt"]);
                            var text = (j["text"]?.ToString() ?? "").Trim();
                            if (stMs <= 0 || edMs < stMs || string.IsNullOrEmpty(text)) continue;
                            if (edMs < minPastMs) continue;
                            actList.Add((stMs, new JsonObject
                            {
                                ["kind"] = j["kind"]?.ToString() ?? "activity",
                                ["text"] = text,
                                ["progress"] = j["progress"]?.ToString() ?? "",
                                ["reportToOwner"] = j["reportToOwner"]?.GetValue<bool>() ?? false,
                                ["startedAt"] = stMs,
                                ["endedAt"] = edMs,
                                ["durationMin"] = ToLong(j["durationMin"]),
                                ["reason"] = j["reason"]?.ToString() ?? "",
                                ["source"] = j["source"]?.ToString() ?? "",
                                ["relieved"] = ToLong(j["relieved"]),
                                ["live"] = false,
                                ["deletable"] = true,
                            }));
                        }
                        catch { }
                    }
                }
                catch { }
            }

            // 3. social-v2.json (live currentActivity + currentOutfit)
            try
            {
                var sv2 = ReadJson(Path.Combine(stateDir, "social-v2.json"));
                JsonNode conv = null;
                if (sv2?["conversations"] is JsonObject convs)
                {
                    if (!string.IsNullOrEmpty(ownerKey)) conv = convs[ownerKey];
                    if (conv == null)
                    {
                        foreach (var kv in convs)
                        {
                            if (kv.Key.StartsWith("private:", StringComparison.Ordinal)) { conv = kv.Value; break; }
                        }
                    }
                }
                if (conv != null)
                {
                    if (conv["currentActivity"] is JsonObject act)
                    {
                        var text = (act["text"]?.ToString() ?? "").Trim();
                        var stMs = ToLong(act["startedAt"]);
                        var expMs = ToLong(act["expiresAt"]);
                        bool expired = expMs > 0 && nowMs >= expMs;
                        if (!string.IsNullOrEmpty(text) && text != "闭眼休息" && stMs > 0 && !expired)
                        {
                            bool isTask = act["reportToOwner"]?.GetValue<bool>() ?? false;
                            actList.Add((stMs, new JsonObject
                            {
                                ["kind"] = isTask ? "task" : "activity",
                                ["text"] = text,
                                ["progress"] = act["progress"]?.ToString() ?? "",
                                ["reportToOwner"] = isTask,
                                ["startedAt"] = stMs,
                                ["endedAt"] = Math.Max(stMs + 60_000L, nowMs),
                                ["durationMin"] = Math.Max(1L, (nowMs - stMs) / 60_000L),
                                ["reason"] = "",
                                ["source"] = act["source"]?.ToString() ?? "agent",
                                ["relieved"] = 0L,
                                ["live"] = true,
                                ["deletable"] = false,
                            }));
                        }
                    }
                    if (conv["currentOutfit"] is JsonObject of)
                    {
                        var text = (of["text"]?.ToString() ?? "").Trim();
                        var updMs = ToLong(of["updatedAt"]);
                        var stale = of["stale"]?.GetValue<bool>() ?? false;
                        if (!string.IsNullOrEmpty(text) && (updMs == 0 || nowMs - updMs < 36L * 3600_000L))
                        {
                            outfitObj = new JsonObject
                            {
                                ["text"] = text,
                                ["updatedAt"] = updMs,
                                ["stale"] = stale,
                            };
                        }
                    }
                }
            }
            catch { }

            // 4. rest.json (live lightRest / nap + sleepDebtMin)
            try
            {
                if (ReadJson(Path.Combine(stateDir, "rest.json")) is JsonObject rest)
                {
                    sleepDebtMin = ToLong(rest["sleepDebtMin"]);
                    var lrStart = ToLong(rest["lightRestStartedAt"]);
                    var lrUntil = ToLong(rest["lightRestUntil"]);
                    if (lrStart > 0 && lrUntil > nowMs)
                    {
                        actList.Add((lrStart, new JsonObject
                        {
                            ["kind"] = "light_rest",
                            ["text"] = "闭眼休息",
                            ["progress"] = "",
                            ["reportToOwner"] = false,
                            ["startedAt"] = lrStart,
                            ["endedAt"] = lrUntil,
                            ["durationMin"] = Math.Max(1L, (lrUntil - lrStart) / 60_000L),
                            ["reason"] = "",
                            ["source"] = "rest",
                            ["relieved"] = 0L,
                            ["live"] = true,
                        }));
                    }
                    var napStart = ToLong(rest["napStartedAt"]);
                    var napUntil = ToLong(rest["napUntil"]);
                    if (napStart > 0 && napUntil > nowMs)
                    {
                        actList.Add((napStart, new JsonObject
                        {
                            ["kind"] = "nap",
                            ["text"] = "小睡",
                            ["progress"] = "",
                            ["reportToOwner"] = false,
                            ["startedAt"] = napStart,
                            ["endedAt"] = napUntil,
                            ["durationMin"] = Math.Max(1L, (napUntil - napStart) / 60_000L),
                            ["reason"] = "",
                            ["source"] = "rest",
                            ["relieved"] = 0L,
                            ["live"] = true,
                        }));
                    }
                }
            }
            catch { }

            if (actList.Count > 500) actList = actList.GetRange(actList.Count - 500, 500);
            foreach (var a in actList) actArr.Add(a.Obj);

            // 5. sleep-log.jsonl + night-rhythm.json
            var sleepStarts = new List<long>();
            try
            {
                var slPath = Path.Combine(stateDir, "sleep-log.jsonl");
                var sleepList = new List<(long SortMs, JsonObject Obj)>();
                foreach (var line in ReadLinesSafe(slPath))
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    try
                    {
                        if (JsonNode.Parse(line) is not JsonObject j) continue;
                        var bedAt = ToLong(j["bedAt"]);
                        var wakeAt = ToLong(j["wakeAt"]);
                        var rawKind = j["kind"]?.ToString() ?? "";
                        if (bedAt > 0 && wakeAt > bedAt)
                        {
                            if (wakeAt < minPastMs) continue;
                            sleepStarts.Add(bedAt);
                            sleepList.Add((bedAt, new JsonObject
                            {
                                ["kind"] = "sleep",
                                ["text"] = (j["text"]?.ToString() ?? "夜间睡眠").Trim(),
                                ["startedAt"] = bedAt,
                                ["endedAt"] = wakeAt,
                                ["durationMin"] = Math.Max(1L, (wakeAt - bedAt) / 60_000L),
                                ["planned"] = false,
                                ["live"] = false,
                                ["deletable"] = true,
                            }));
                        }
                        else if ((rawKind == "stay-up" || rawKind == "stay-up-ask") && ToLong(j["to"]) > 0)
                        {
                            var toMs = ToLong(j["to"]);
                            if (toMs < minPastMs) continue;
                            var fromMs = ToLong(j["from"]);
                            var msg = (j["reason"]?.ToString() ?? j["text"]?.ToString() ?? "推迟入睡").Trim();
                            sleepList.Add((toMs, new JsonObject
                            {
                                ["kind"] = "stay_up",
                                ["text"] = msg,
                                ["startedAt"] = toMs,
                                ["endedAt"] = toMs,
                                ["fromMs"] = fromMs,
                                ["toMs"] = toMs,
                                ["durationMin"] = 0L,
                                ["planned"] = false,
                                ["live"] = false,
                                ["deletable"] = true,
                            }));
                        }
                    }
                    catch { }
                }

                var nr = ReadJson(Path.Combine(stateDir, "night-rhythm.json"));
                if (nr?["nightPlan"] is JsonObject plan)
                {
                    var pAt = ToLong(plan["atMs"]);
                    var pWake = ToLong(plan["wakeAt"]);
                    bool fired = plan["fired"]?.GetValue<bool>() ?? false;
                    bool custom = plan["wakeAtCustom"]?.GetValue<bool>() ?? false;
                    bool alreadyLogged = sleepStarts.Any(s => Math.Abs(s - pAt) < 10L * 60_000L);
                    if (pAt > 0 && pWake > pAt && !alreadyLogged && (pWake >= nowMs - 86400_000L))
                    {
                        sleepList.Add((pAt, new JsonObject
                        {
                            ["kind"] = "sleep_plan",
                            ["text"] = fired ? "夜间睡眠中" : "今晚预计睡眠",
                            ["startedAt"] = pAt,
                            ["endedAt"] = pWake,
                            ["durationMin"] = Math.Max(1L, (pWake - pAt) / 60_000L),
                            ["planned"] = !fired,
                            ["live"] = fired,
                            ["custom"] = custom,
                            ["deletable"] = false,
                        }));
                    }
                }

                if (sleepList.Count > 250) sleepList = sleepList.GetRange(sleepList.Count - 250, 250);
                foreach (var s in sleepList) sleepArr.Add(s.Obj);
            }
            catch { }
        }

        var root = new JsonObject
        {
            ["todos"] = todosArr,
            ["activities"] = actArr,
            ["sleeps"] = sleepArr,
            ["outfit"] = outfitObj,
            ["meta"] = new JsonObject
            {
                ["companionName"] = cfg.CompanionName,
                ["nowMs"] = nowMs,
                ["hasActivityLog"] = hasActivityLog,
                ["sleepDebtMin"] = sleepDebtMin,
            },
        };
        return root.ToJsonString();
    }
}

internal static class Actions
{
    public static string ConsoleToken()
    {
        var stateDir = ConfigStore.Current.StateDir;
        if (string.IsNullOrWhiteSpace(stateDir)) return "";
        try { return File.ReadAllText(Path.Combine(stateDir, "console-token")).Trim(); }
        catch { return ""; }
    }

    public static string RestartBridge()
    {
        var cfg = ConfigStore.Current;
        if (!cfg.HasValidBridge) return "请先在「环境」页配置正确的 qq-bridge 目录";
        var nodeExe = !string.IsNullOrWhiteSpace(cfg.NodeExe) && File.Exists(cfg.NodeExe) ? cfg.NodeExe : "node";

        var killed = KillByPort(cfg.Ports.Bridge);
        try { if (!string.IsNullOrEmpty(cfg.StateDir)) File.Delete(Path.Combine(cfg.StateDir, "bridge.lock")); } catch { }
        // 不把子进程 stdout/stderr 管道绑在面板进程上，防止面板退出/重启导致 EPIPE 崩溃
        var psi = new ProcessStartInfo
        {
            FileName = "cmd.exe",
            Arguments = $"/d /s /c \"\"{nodeExe}\" src\\bridge.js >> auto-out.log 2>> auto-err.log\"",
            WorkingDirectory = cfg.BridgeDir,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        if (!string.IsNullOrWhiteSpace(cfg.DshHome))
            psi.Environment["DSH_HOME"] = cfg.DshHome;

        if (Process.Start(psi) == null) return "启动桥接进程失败";
        Probe.ResetCache();
        return killed ? "已重启桥接（旧进程已结束）" : "已启动桥接";
    }

    public static string RestartBridgeWithProgress(Action<string, int> report)
    {
        var cfg = ConfigStore.Current;
        if (!cfg.HasValidBridge) return "请先在「环境」页配置正确的 qq-bridge 目录";
        report("正在停止旧桥接进程…", 20);
        var killed = KillByPort(cfg.Ports.Bridge);
        Thread.Sleep(500);
        report("正在拉起桥接核心…", 50);
        var startMsg = RestartBridge();
        var msg = killed ? "已重启桥接（旧进程已结束）" : startMsg;
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < 15000)
        {
            if (Probe.TcpAsync(cfg.Ports.Bridge, 400).GetAwaiter().GetResult())
            {
                report("桥接核心已就绪", 100);
                return msg;
            }
            report("等待桥接端口就绪…", Math.Min(92, 55 + (int)(sw.ElapsedMilliseconds / 400)));
            Thread.Sleep(600);
        }
        report("桥接进程已启动", 100);
        return msg + "（端口仍在初始化）";
    }

    public static bool KillByPort(int port)
    {
        if (port <= 0) return false;
        try
        {
            var psi = new ProcessStartInfo("netstat", "-ano") { RedirectStandardOutput = true, UseShellExecute = false, CreateNoWindow = true };
            using var p = Process.Start(psi);
            var text = p.StandardOutput.ReadToEnd();
            p.WaitForExit(3000);
            foreach (var line in text.Split('\n'))
            {
                if (!line.Contains(":" + port) || !line.Contains("LISTENING")) continue;
                var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length < 5) continue;
                if (int.TryParse(parts[^1], out var pid))
                {
                    try { Process.GetProcessById(pid).Kill(true); return true; } catch { }
                }
            }
        }
        catch { }
        return false;
    }

    public static string PostBridge(string path, string json)
    {
        var cfg = ConfigStore.Current;
        try
        {
            using var h = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
            h.DefaultRequestHeaders.TryAddWithoutValidation("x-console-token", ConsoleToken());
            var content = new StringContent(json, Encoding.UTF8, "application/json");
            var resp = h.PostAsync($"http://127.0.0.1:{cfg.Ports.Bridge}{path}", content).GetAwaiter().GetResult();
            return resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
        }
        catch (Exception ex) { return "{\"ok\":false,\"error\":\"" + ex.Message.Replace("\"", "") + "\"}"; }
    }

    private static readonly object _schedLock = new();

    private static void WriteFileAtomic(string path, string content)
    {
        var tmp = path + ".jx.tmp";
        var utf8NoBom = new UTF8Encoding(false);
        try
        {
            File.WriteAllText(tmp, content, utf8NoBom);
            File.Move(tmp, path, overwrite: true);
        }
        catch
        {
            try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
            File.WriteAllText(path, content, utf8NoBom);
        }
    }

    private static string Base36Tail(long value, int len)
    {
        const string chars = "0123456789abcdefghijklmnopqrstuvwxyz";
        if (value <= 0) return new string('0', len);
        var buf = new char[16];
        int pos = buf.Length;
        while (value > 0 && pos > 0)
        {
            buf[--pos] = chars[(int)(value % 36)];
            value /= 36;
        }
        var s = new string(buf, pos, buf.Length - pos);
        return s.Length <= len ? s : s[^len..];
    }

    private static string ResolveSchedStateDir(string overrideDir)
    {
        var d = !string.IsNullOrWhiteSpace(overrideDir) ? overrideDir.Trim() : ConfigStore.Current.StateDir;
        if (string.IsNullOrWhiteSpace(d)) return "";
        return d;
    }

    private static (bool Reached, bool Ok, string Id, string Error) TryBridgeTodo(string op, object payload)
    {
        if (!Probe.Tcp(ConfigStore.Current.Ports.Bridge, 250)) return (false, false, "", "");
        var raw = PostBridge("/api/socialV2/todo", JsonSerializer.Serialize(payload));
        if (string.IsNullOrWhiteSpace(raw) || !raw.TrimStart().StartsWith("{"))
            return (false, false, "", "");
        try
        {
            var j = JsonNode.Parse(raw);
            var ok = j?["ok"]?.GetValue<bool>() ?? false;
            var id = j?["id"]?.ToString() ?? "";
            var err = j?["error"]?.ToString() ?? "";
            return (true, ok, id, err);
        }
        catch
        {
            return (false, false, "", "");
        }
    }

    private static JsonArray ReadTodosArray(string todoPath)
    {
        if (!File.Exists(todoPath)) return new JsonArray();
        try
        {
            var node = JsonNode.Parse(File.ReadAllText(todoPath, Encoding.UTF8));
            return node as JsonArray ?? new JsonArray();
        }
        catch
        {
            return new JsonArray();
        }
    }

    private static void WriteTodosArray(string todoPath, JsonArray arr)
    {
        while (arr.Count > 200) arr.RemoveAt(0);
        WriteFileAtomic(todoPath, arr.ToJsonString(ConfigStore.JsonOpts));
    }

    public static (bool Ok, string Message, string FocusUid) SchedAddTodo(JsonNode msg, string stateDirOverride = null, bool skipBridge = false)
    {
        var text = (msg?["text"]?.ToString() ?? "").Trim();
        if (text.Length > 200) text = text[..200];
        var atMs = Probe.ToLong(msg?["atMs"]);
        var wakeMe = msg?["wakeMe"]?.GetValue<bool>() ?? false;
        if (string.IsNullOrEmpty(text)) return (false, "请填写待办内容", "");
        if (atMs <= 0) return (false, "请选择有效的日期与时间", "");

        var stateDir = ResolveSchedStateDir(stateDirOverride);
        if (string.IsNullOrEmpty(stateDir) || !Directory.Exists(stateDir))
            return (false, "状态目录不存在，请先检查「环境」配置", "");

        if (!skipBridge)
        {
            var (reached, ok, bid, err) = TryBridgeTodo("add", new { op = "add", text, atMs, wakeMe });
            if (reached)
            {
                if (ok) return (true, wakeMe ? "已新建起床闹钟" : "已新建待办", string.IsNullOrEmpty(bid) ? "" : ("td-" + bid));
                return (false, string.IsNullOrWhiteSpace(err) ? "桥接拒绝创建待办" : err, "");
            }
        }

        lock (_schedLock)
        {
            var todoPath = Path.Combine(stateDir, "todos.json");
            var arr = ReadTodosArray(todoPath);
            var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var id = "T" + Base36Tail(nowMs, 5);
            arr.Add(new JsonObject
            {
                ["id"] = id,
                ["text"] = text,
                ["atMs"] = atMs,
                ["done"] = false,
                ["fired"] = false,
                ["createdAt"] = nowMs,
                ["wakeMe"] = wakeMe,
            });
            WriteTodosArray(todoPath, arr);
            var suffix = skipBridge ? "" : "（桥接离线，启动后生效）";
            return (true, (wakeMe ? "已新建起床闹钟" : "已新建待办") + suffix, "td-" + id);
        }
    }

    public static (bool Ok, string Message, string FocusUid) SchedUpdateTodo(JsonNode msg, string stateDirOverride = null, bool skipBridge = false)
    {
        var id = (msg?["id"]?.ToString() ?? "").Trim();
        var text = (msg?["text"]?.ToString() ?? "").Trim();
        if (text.Length > 200) text = text[..200];
        var atMs = Probe.ToLong(msg?["atMs"]);
        var wakeMe = msg?["wakeMe"]?.GetValue<bool>() ?? false;
        if (string.IsNullOrEmpty(id)) return (false, "缺少待办编号", "");
        if (string.IsNullOrEmpty(text)) return (false, "请填写待办内容", "");
        if (atMs <= 0) return (false, "请选择有效的日期与时间", "");

        var stateDir = ResolveSchedStateDir(stateDirOverride);
        if (string.IsNullOrEmpty(stateDir) || !Directory.Exists(stateDir))
            return (false, "状态目录不存在", "");

        if (!skipBridge)
        {
            var (reached, ok, _, err) = TryBridgeTodo("update", new { op = "update", id, text, atMs, wakeMe });
            if (reached)
            {
                if (ok) return (true, "已更新待办", "td-" + id);
                if (!string.IsNullOrEmpty(err) && err.Contains("不记录", StringComparison.Ordinal))
                    return (false, err, "");
            }
        }

        lock (_schedLock)
        {
            var todoPath = Path.Combine(stateDir, "todos.json");
            var arr = ReadTodosArray(todoPath);
            JsonObject target = null;
            foreach (var node in arr)
            {
                if (node is JsonObject obj && string.Equals(obj["id"]?.ToString(), id, StringComparison.Ordinal))
                {
                    target = obj;
                    break;
                }
            }
            if (target == null) return (false, "未找到要修改的待办", "");
            var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            target["text"] = text;
            target["wakeMe"] = wakeMe;
            target["atMs"] = atMs;
            if (atMs > nowMs) target["fired"] = false;
            WriteTodosArray(todoPath, arr);
            return (true, "已更新待办", "td-" + id);
        }
    }

    public static (bool Ok, string Message, string FocusUid) SchedToggleTodo(JsonNode msg, string stateDirOverride = null, bool skipBridge = false)
    {
        var id = (msg?["id"]?.ToString() ?? "").Trim();
        var done = msg?["done"]?.GetValue<bool>() ?? true;
        if (string.IsNullOrEmpty(id)) return (false, "缺少待办编号", "");

        var stateDir = ResolveSchedStateDir(stateDirOverride);
        if (string.IsNullOrEmpty(stateDir) || !Directory.Exists(stateDir))
            return (false, "状态目录不存在", "");

        if (done && !skipBridge)
        {
            var (reached, ok, _, _) = TryBridgeTodo("done", new { op = "done", id });
            if (reached && ok) return (true, "已标为完成", "td-" + id);
        }

        lock (_schedLock)
        {
            var todoPath = Path.Combine(stateDir, "todos.json");
            var arr = ReadTodosArray(todoPath);
            JsonObject target = null;
            foreach (var node in arr)
            {
                if (node is JsonObject obj && string.Equals(obj["id"]?.ToString(), id, StringComparison.Ordinal))
                {
                    target = obj;
                    break;
                }
            }
            if (target == null) return (false, "未找到该待办", "");
            var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            target["done"] = done;
            if (done)
            {
                target["doneAt"] = nowMs;
            }
            else
            {
                target.Remove("doneAt");
                var atMs = Probe.ToLong(target["atMs"]);
                target["fired"] = atMs <= nowMs;
            }
            WriteTodosArray(todoPath, arr);
            return (true, done ? "已标为完成" : "已恢复为未完成", "td-" + id);
        }
    }

    public static (bool Ok, string Message, string FocusUid) SchedDeleteTodo(JsonNode msg, string stateDirOverride = null)
    {
        var id = (msg?["id"]?.ToString() ?? "").Trim();
        var fallbackAtMs = Probe.ToLong(msg?["atMs"]);
        var fallbackText = (msg?["text"]?.ToString() ?? "").Trim();
        if (string.IsNullOrEmpty(id) && fallbackAtMs <= 0)
            return (false, "缺少待办标识", "");

        var stateDir = ResolveSchedStateDir(stateDirOverride);
        if (string.IsNullOrEmpty(stateDir) || !Directory.Exists(stateDir))
            return (false, "状态目录不存在", "");

        lock (_schedLock)
        {
            var todoPath = Path.Combine(stateDir, "todos.json");
            var arr = ReadTodosArray(todoPath);
            int idx = -1;
            for (int i = 0; i < arr.Count; i++)
            {
                if (arr[i] is not JsonObject obj) continue;
                if (!string.IsNullOrEmpty(id))
                {
                    if (string.Equals(obj["id"]?.ToString(), id, StringComparison.Ordinal)) { idx = i; break; }
                }
                else
                {
                    var objAt = Probe.ToLong(obj["atMs"]);
                    var objTxt = (obj["text"]?.ToString() ?? "").Trim();
                    if (objAt == fallbackAtMs && (string.IsNullOrEmpty(fallbackText) || objTxt == fallbackText))
                    {
                        idx = i;
                        break;
                    }
                }
            }
            if (idx < 0) return (false, "未找到该待办（可能已被删除）", "");
            arr.RemoveAt(idx);
            WriteTodosArray(todoPath, arr);
            return (true, "已删除待办", "");
        }
    }

    public static (bool Ok, string Message, string FocusUid) SchedDeleteHistory(JsonNode msg, string stateDirOverride = null)
    {
        var source = (msg?["source"]?.ToString() ?? "").Trim();
        if (source != "activity" && source != "sleep")
            return (false, "不支持删除该类型的日程记录", "");

        var itemsArr = msg?["items"] as JsonArray;
        if (itemsArr == null || itemsArr.Count == 0)
            return (false, "未指定要移除的历史记录", "");

        var stateDir = ResolveSchedStateDir(stateDirOverride);
        if (string.IsNullOrEmpty(stateDir) || !Directory.Exists(stateDir))
            return (false, "状态目录不存在", "");

        var targets = new List<(string Kind, long StartedAt, long EndedAt, long FromMs, long ToMs, string Text)>();
        foreach (var node in itemsArr)
        {
            if (node is not JsonObject o) continue;
            targets.Add((
                (o["kind"]?.ToString() ?? "").Trim(),
                Probe.ToLong(o["startedAt"]),
                Probe.ToLong(o["endedAt"]),
                Probe.ToLong(o["fromMs"]),
                Probe.ToLong(o["toMs"]),
                (o["text"]?.ToString() ?? "").Trim()
            ));
        }
        if (targets.Count == 0) return (false, "未指定有效的历史记录", "");

        lock (_schedLock)
        {
            var fileName = source == "activity" ? "activity-log.jsonl" : "sleep-log.jsonl";
            var logPath = Path.Combine(stateDir, fileName);
            if (!File.Exists(logPath)) return (false, "找不到历史日志文件", "");

            var kept = new List<string>();
            int removed = 0;
            foreach (var rawLine in Probe.ReadLinesSafe(logPath))
            {
                if (string.IsNullOrWhiteSpace(rawLine)) continue;
                bool matched = false;
                if (targets.Count > 0)
                {
                    try
                    {
                        if (JsonNode.Parse(rawLine) is JsonObject j)
                        {
                            if (source == "activity")
                            {
                                var kind = (j["kind"]?.ToString() ?? "activity").Trim();
                                var st = Probe.ToLong(j["startedAt"]);
                                var ed = Probe.ToLong(j["endedAt"]);
                                var txt = (j["text"]?.ToString() ?? "").Trim();
                                int hit = targets.FindIndex(t =>
                                    t.StartedAt == st && t.EndedAt == ed
                                    && (string.IsNullOrEmpty(t.Kind) || t.Kind == kind)
                                    && (string.IsNullOrEmpty(t.Text) || t.Text == txt));
                                if (hit >= 0) { targets.RemoveAt(hit); matched = true; }
                            }
                            else
                            {
                                var bedAt = Probe.ToLong(j["bedAt"]);
                                var wakeAt = Probe.ToLong(j["wakeAt"]);
                                var rawKind = (j["kind"]?.ToString() ?? "").Trim();
                                var toMs = Probe.ToLong(j["to"]);
                                var fromMs = Probe.ToLong(j["from"]);
                                int hit = -1;
                                if (bedAt > 0 && wakeAt > bedAt)
                                {
                                    hit = targets.FindIndex(t =>
                                        (string.IsNullOrEmpty(t.Kind) || t.Kind == "sleep")
                                        && t.StartedAt == bedAt && t.EndedAt == wakeAt);
                                }
                                else if ((rawKind == "stay-up" || rawKind == "stay-up-ask") && toMs > 0)
                                {
                                    hit = targets.FindIndex(t =>
                                        t.Kind == "stay_up"
                                        && (t.ToMs > 0 ? t.ToMs : t.StartedAt) == toMs
                                        && (t.FromMs <= 0 || t.FromMs == fromMs));
                                }
                                if (hit >= 0) { targets.RemoveAt(hit); matched = true; }
                            }
                        }
                    }
                    catch { }
                }
                if (matched) removed++;
                else kept.Add(rawLine);
            }

            if (removed == 0) return (false, "未找到对应的历史记录（可能已被移除）", "");
            var body = kept.Count > 0 ? string.Join("\n", kept) + "\n" : "";
            WriteFileAtomic(logPath, body);
            return (true, removed > 1 ? $"已移除 {removed} 条历史记录" : "已从日程移除该记录", "");
        }
    }

    private static string SafeTaskName(string raw)
    {
        var t = (raw ?? "").Trim();
        if (string.IsNullOrEmpty(t) || t.IndexOfAny(new[] { '"', '\'', ';', '&', '|', '$', '`', '\r', '\n' }) >= 0)
            return "";
        return t;
    }

    public static bool KillGuardian()
    {
        var task = SafeTaskName(ConfigStore.Current.GuardianTaskName);
        if (string.IsNullOrEmpty(task)) return false;
        try
        {
            var psi = new ProcessStartInfo("schtasks", $"/change /tn \"{task}\" /disable")
            { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true };
            using var proc = Process.Start(psi);
            proc?.WaitForExit(5000);
            return true;
        }
        catch { return false; }
    }

    public static bool EnsureGuardian()
    {
        var task = SafeTaskName(ConfigStore.Current.GuardianTaskName);
        if (string.IsNullOrEmpty(task)) return false;
        try
        {
            using (var p1 = Process.Start(new ProcessStartInfo("schtasks", $"/change /tn \"{task}\" /enable")
            { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true }))
            {
                p1?.WaitForExit(5000);
            }
            using (var p2 = Process.Start(new ProcessStartInfo("schtasks", $"/run /tn \"{task}\"")
            { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true }))
            {
                p2?.WaitForExit(5000);
            }
            return true;
        }
        catch { return false; }
    }

    private static void EnableGuardianTaskOnly()
    {
        var task = SafeTaskName(ConfigStore.Current.GuardianTaskName);
        if (string.IsNullOrEmpty(task)) return;
        try
        {
            using var proc = Process.Start(new ProcessStartInfo("schtasks", $"/change /tn \"{task}\" /enable")
            { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true });
            proc?.WaitForExit(5000);
        }
        catch { }
    }

    private static ProcessStartInfo BuildDshDesktopStartInfo(AppConfig cfg)
    {
        var psi = new ProcessStartInfo
        {
            FileName = cfg.DshDesktopExe,
            WorkingDirectory = Path.GetDirectoryName(cfg.DshDesktopExe) ?? "",
            UseShellExecute = false,
        };
        if (!string.IsNullOrWhiteSpace(cfg.DshHome))
            psi.Environment["DSH_HOME"] = cfg.DshHome;
        return psi;
    }

    public static string OpenDshDesktopOrWeb()
    {
        var cfg = ConfigStore.Current;
        if (!string.IsNullOrWhiteSpace(cfg.DshDesktopExe) && File.Exists(cfg.DshDesktopExe))
        {
            try
            {
                Process.Start(BuildDshDesktopStartInfo(cfg));
                return "已打开 DSH 桌面端";
            }
            catch (Exception ex) { return "打开 DSH 桌面端失败：" + ex.Message; }
        }
        OpenUrl($"http://127.0.0.1:{cfg.Ports.Dsh}");
        return "未配置 DSH 桌面端路径，已改用网页版打开";
    }

    public static string EnsureDshDesktop(Action<string, int> report, int timeoutMs = 30000)
    {
        var cfg = ConfigStore.Current;
        if (Probe.Tcp(cfg.Ports.Dsh, 350)) return "DSH 已在运行";
        if (string.IsNullOrWhiteSpace(cfg.DshDesktopExe) || !File.Exists(cfg.DshDesktopExe))
            return "DSH 未运行且未配置桌面端路径（跳过）";
        try
        {
            Process.Start(BuildDshDesktopStartInfo(cfg));
        }
        catch (Exception ex) { return "启动 DSH 桌面端失败：" + ex.Message; }

        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < timeoutMs)
        {
            if (Probe.TcpAsync(cfg.Ports.Dsh, 400).GetAwaiter().GetResult()) return "DSH 桌面端已就绪";
            report("等待 DSH 桌面端就绪…", 18);
            Thread.Sleep(800);
        }
        return $"DSH 桌面端已启动（{cfg.Ports.Dsh} 端口仍未连通）";
    }

    public static string StartDshWithProgress(Action<string, int> report)
    {
        var cfg = ConfigStore.Current;
        report("正在检查 DSH 状态…", 10);
        if (Probe.TcpAsync(cfg.Ports.Dsh, 400).GetAwaiter().GetResult())
        {
            report("DSH 已在运行", 100);
            return "DSH 本来就开着";
        }
        if (string.IsNullOrWhiteSpace(cfg.DshDesktopExe) || !File.Exists(cfg.DshDesktopExe))
        {
            report("未配置路径", 100);
            return "未配置 DSH 桌面端路径，请在「环境」页设置 DeepSeek Harness.exe";
        }
        try
        {
            Process.Start(BuildDshDesktopStartInfo(cfg));
        }
        catch (Exception ex)
        {
            report("启动失败", 100);
            return "启动 DSH 桌面端失败：" + ex.Message;
        }
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < 30000)
        {
            if (Probe.TcpAsync(cfg.Ports.Dsh, 400).GetAwaiter().GetResult())
            {
                Probe.ResetCache();
                report("DSH 桌面端已就绪", 100);
                return "DSH 桌面端已启动并就绪";
            }
            var pct = Math.Min(92, 20 + (int)(sw.ElapsedMilliseconds * 72 / 30000));
            report("正在拉起 DSH 桌面端…", pct);
            Thread.Sleep(800);
        }
        Probe.ResetCache();
        report("DSH 已启动", 100);
        return "DSH 已启动，端口仍在初始化…";
    }

    public static bool StopDsh()
    {
        var cfg = ConfigStore.Current;
        bool stopped = false;
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "DeepSeek Harness" };
        if (!string.IsNullOrWhiteSpace(cfg.DshDesktopExe))
        {
            var n = Path.GetFileNameWithoutExtension(cfg.DshDesktopExe);
            if (!string.IsNullOrWhiteSpace(n)) names.Add(n);
        }

        foreach (var procName in names)
        {
            try
            {
                var procs = Process.GetProcessesByName(procName);
                if (procs.Length == 0) continue;
                stopped = true;
                foreach (var p in procs)
                {
                    try { if (p.MainWindowHandle != IntPtr.Zero) p.CloseMainWindow(); } catch { }
                }
                var sw = Stopwatch.StartNew();
                while (sw.ElapsedMilliseconds < 1500)
                {
                    if (Process.GetProcessesByName(procName).Length == 0) break;
                    Thread.Sleep(200);
                }
                foreach (var p in Process.GetProcessesByName(procName))
                {
                    try { p.Kill(true); } catch { }
                }
            }
            catch { }
        }

        if (KillByPort(cfg.Ports.Dsh)) stopped = true;
        return stopped;
    }

    public static string StopDshWithProgress(Action<string, int> report)
    {
        var cfg = ConfigStore.Current;
        report("正在关闭 DSH 桌面端…", 35);
        var stopped = StopDsh();
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < 8000)
        {
            if (!Probe.TcpAsync(cfg.Ports.Dsh, 350).GetAwaiter().GetResult()) break;
            report($"等待 {cfg.Ports.Dsh} 端口释放…", Math.Min(90, 50 + (int)(sw.ElapsedMilliseconds / 150)));
            Thread.Sleep(400);
        }
        Probe.ResetCache();
        report(stopped ? "DSH 桌面端已关闭" : "DSH 未在运行", 100);
        return stopped ? "DSH 桌面端已关闭" : "DSH 本来就没开";
    }

    public static string RestartDshWithProgress(Action<string, int> report)
    {
        var cfg = ConfigStore.Current;
        if (string.IsNullOrWhiteSpace(cfg.DshDesktopExe) || !File.Exists(cfg.DshDesktopExe))
        {
            report("未配置路径", 100);
            return "未配置 DSH 桌面端路径，请在「环境」页设置 DeepSeek Harness.exe";
        }
        report("正在关闭 DSH 桌面端…", 20);
        StopDsh();
        var stopSw = Stopwatch.StartNew();
        while (stopSw.ElapsedMilliseconds < 8000)
        {
            if (!Probe.TcpAsync(cfg.Ports.Dsh, 350).GetAwaiter().GetResult()) break;
            report($"等待 {cfg.Ports.Dsh} 端口释放…", Math.Min(45, 22 + (int)(stopSw.ElapsedMilliseconds / 350)));
            Thread.Sleep(400);
        }
        Thread.Sleep(500);
        report("正在重新拉起 DSH 桌面端…", 55);
        try
        {
            Process.Start(BuildDshDesktopStartInfo(cfg));
        }
        catch (Exception ex)
        {
            Probe.ResetCache();
            report("重启失败", 100);
            return "启动 DSH 桌面端失败：" + ex.Message;
        }
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < 30000)
        {
            if (Probe.TcpAsync(cfg.Ports.Dsh, 400).GetAwaiter().GetResult())
            {
                Probe.ResetCache();
                report("DSH 桌面端已重启", 100);
                return "DSH 桌面端已重启并就绪";
            }
            var pct = Math.Min(92, 55 + (int)(sw.ElapsedMilliseconds * 37 / 30000));
            report("正在拉起 DSH 桌面端…", pct);
            Thread.Sleep(800);
        }
        Probe.ResetCache();
        report("DSH 已重启", 100);
        return "DSH 桌面端已重启，端口仍在初始化…";
    }

    public static string StartBridgeWithProgress(Action<string, int> report)
    {
        EnableGuardianTaskOnly();
        return RestartBridgeWithProgress(report);
    }

    public static string StopBridgeWithProgress(Action<string, int> report)
    {
        var cfg = ConfigStore.Current;
        if (!string.IsNullOrWhiteSpace(cfg.GuardianTaskName))
        {
            report("正在停用守护任务…", 20);
            KillGuardian();
        }
        report("正在停止桥接核心…", 55);
        var killed = KillByPort(cfg.Ports.Bridge);
        try { if (!string.IsNullOrEmpty(cfg.StateDir)) File.Delete(Path.Combine(cfg.StateDir, "bridge.lock")); } catch { }
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < 6000)
        {
            if (!Probe.TcpAsync(cfg.Ports.Bridge, 350).GetAwaiter().GetResult()) break;
            Thread.Sleep(350);
        }
        Probe.ResetCache();
        report(killed ? "桥接核心已停止" : "桥接核心未在运行", 100);
        return killed ? "桥接核心已停止" : "桥接核心本来就没跑";
    }

    public static string StartSnowlumaWithProgress(Action<string, int> report)
    {
        report("确保 QQ 在线…", 20);
        var qq = EnsureQQ();
        report("正在启动 SnowLuma…", 50);
        var startMsg = RestartSnowluma();
        report("等待 SnowLuma 就绪…", 75);
        var waitMsg = WaitSnowlumaLogin(report);
        Probe.ResetCache();
        report("完成", 100);
        return qq + "；" + startMsg + "；" + waitMsg;
    }

    public static string RestartSnowlumaWithProgress(Action<string, int> report)
    {
        var cfg = ConfigStore.Current;
        report("正在停止 SnowLuma…", 15);
        KillByPort(cfg.Ports.Snowluma);
        KillByPort(cfg.Ports.SnowlumaWeb);
        var stopSw = Stopwatch.StartNew();
        while (stopSw.ElapsedMilliseconds < 4000)
        {
            if (!Probe.TcpAsync(cfg.Ports.Snowluma, 300).GetAwaiter().GetResult()) break;
            Thread.Sleep(300);
        }
        report("确保 QQ 在线…", 30);
        var qq = EnsureQQ();
        report("正在重启 SnowLuma…", 55);
        var startMsg = RestartSnowluma();
        report("等待 SnowLuma 就绪…", 75);
        var waitMsg = WaitSnowlumaLogin(report);
        Probe.ResetCache();
        report("完成", 100);
        return qq + "；" + startMsg + "；" + waitMsg;
    }

    public static string StopSnowlumaWithProgress(Action<string, int> report)
    {
        var cfg = ConfigStore.Current;
        if (!string.IsNullOrWhiteSpace(cfg.GuardianTaskName))
        {
            report("正在停用守护任务…", 20);
            KillGuardian();
        }
        report("正在停止 SnowLuma…", 45);
        var killed = KillByPort(cfg.Ports.Snowluma) || KillByPort(cfg.Ports.SnowlumaWeb);
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < 6000)
        {
            if (!Probe.TcpAsync(cfg.Ports.Snowluma, 350).GetAwaiter().GetResult()) break;
            Thread.Sleep(350);
        }
        Probe.ResetCache();
        report(killed ? "SnowLuma 已停止" : "SnowLuma 未在运行", 100);
        return killed ? "SnowLuma 已停止" : "SnowLuma 本来就没跑";
    }

    public static string StopAll(Action<string, int> report, bool closeDsh = false)
    {
        var cfg = ConfigStore.Current;
        var sb = new StringBuilder();
        if (!string.IsNullOrWhiteSpace(cfg.GuardianTaskName))
        {
            report("停止守护", 5);
            sb.Append(KillGuardian() ? "守护已停；" : "守护未禁用；");
            Thread.Sleep(400);
        }
        report("停止桥接", 20);
        var b = KillByPort(cfg.Ports.Bridge);
        try { if (!string.IsNullOrEmpty(cfg.StateDir)) File.Delete(Path.Combine(cfg.StateDir, "bridge.lock")); } catch { }
        sb.Append(b ? "桥接已停" : "桥接未运行");
        Thread.Sleep(600);
        report("停止 SnowLuma", 55);
        var s = KillByPort(cfg.Ports.Snowluma) || KillByPort(cfg.Ports.SnowlumaWeb);
        sb.Append("；").Append(s ? "SnowLuma 已停" : "SnowLuma 未运行");
        if (cfg.Features.Comfyui != "hide")
        {
            Thread.Sleep(500);
            report("停止 ComfyUI", 80);
            var c = KillByPort(cfg.Ports.Comfyui);
            sb.Append("；").Append(c ? "ComfyUI 已停" : "ComfyUI 未运行");
        }
        if (closeDsh)
        {
            report("停止 DSH 桌面端", 90);
            var d = StopDsh();
            var sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < 6000)
            {
                if (!Probe.TcpAsync(cfg.Ports.Dsh, 350).GetAwaiter().GetResult()) break;
                Thread.Sleep(350);
            }
            sb.Append(d ? "；DSH 已停" : "；DSH 未运行");
        }
        Probe.ResetCache();
        report("全部服务已停止", 100);
        return sb.ToString();
    }

    public static string WaitSnowlumaLogin(Action<string, int> report, int timeoutMs = 30000)
    {
        var cfg = ConfigStore.Current;
        var logPath = string.IsNullOrWhiteSpace(cfg.SnowlumaDir) ? "" : Path.Combine(cfg.SnowlumaDir, "auto-out.log");
        var deadline = DateTime.Now.AddMilliseconds(timeoutMs);
        while (DateTime.Now < deadline)
        {
            if (Probe.Tcp(cfg.Ports.Snowluma, 400))
            {
                try
                {
                    if (!string.IsNullOrEmpty(logPath) && File.Exists(logPath))
                    {
                        var tail = string.Join("\n", File.ReadLines(logPath).TakeLast(20));
                        var m = System.Text.RegularExpressions.Regex.Match(tail, @"账号:\s*(\d+)");
                        if (m.Success) return "SnowLuma 已上线 " + m.Groups[1].Value;
                    }
                }
                catch { }
                return "SnowLuma 端口已开";
            }
            Thread.Sleep(1000);
        }
        return "SnowLuma 30 秒内未就绪";
    }

    public static string RestartAll2(Action<string, int> report)
    {
        var cfg = ConfigStore.Current;
        var sb = new StringBuilder();
        if (!string.IsNullOrWhiteSpace(cfg.GuardianTaskName))
        {
            report("确保守护", 5);
            sb.Append(EnsureGuardian() ? "守护已就绪；" : "守护启动跳过；");
            Thread.Sleep(400);
        }
        if (!Probe.Tcp(cfg.Ports.Dsh, 350) && !string.IsNullOrWhiteSpace(cfg.DshDesktopExe) && File.Exists(cfg.DshDesktopExe))
        {
            report("确保 DSH 桌面端", 12);
            sb.Append(EnsureDshDesktop(report)).Append("；");
            Thread.Sleep(300);
        }
        report("停止桥接", 20);
        KillByPort(cfg.Ports.Bridge);
        Thread.Sleep(600);
        report("停止 SnowLuma", 30);
        KillByPort(cfg.Ports.Snowluma);
        KillByPort(cfg.Ports.SnowlumaWeb);
        Thread.Sleep(600);
        report("检查 QQ", 45);
        sb.Append(EnsureQQ());
        report("启动 SnowLuma", 58);
        sb.Append("；").Append(RestartSnowluma());
        report("等 SnowLuma 就绪", 72);
        sb.Append("；").Append(WaitSnowlumaLogin(report));
        Thread.Sleep(600);
        report("启动桥接", 85);
        sb.Append("；").Append(RestartBridge());
        report("完成", 100);
        return sb.ToString();
    }

    private static bool QQRunning()
    {
        try { return Process.GetProcessesByName("QQ").Length > 0; } catch { return false; }
    }

    public static string EnsureQQ(int timeoutMs = 60000)
    {
        if (QQRunning()) return "QQ 已在运行";
        var exe = ConfigStore.Current.QqExe;
        if (string.IsNullOrWhiteSpace(exe) || !File.Exists(exe)) return "QQ 未运行且未配置路径（跳过）";
        try
        {
            Process.Start(new ProcessStartInfo(exe)
            {
                UseShellExecute = true,
                WorkingDirectory = Path.GetDirectoryName(exe) ?? "",
            });
        }
        catch (Exception ex) { return "启动 QQ 失败：" + ex.Message; }
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < timeoutMs)
        {
            Thread.Sleep(1500);
            if (QQRunning()) return "QQ 已启动";
        }
        return "QQ 启动超时（60 秒）";
    }

    public static string RestartSnowluma()
    {
        var cfg = ConfigStore.Current;
        try
        {
            var killed = KillByPort(cfg.Ports.Snowluma) || KillByPort(cfg.Ports.SnowlumaWeb);
            if (string.IsNullOrWhiteSpace(cfg.SnowlumaDir)) return "未配置 SnowLuma 目录";
            var entry = Path.Combine(cfg.SnowlumaDir, "index.mjs");
            if (!File.Exists(entry)) return "SnowLuma 入口 index.mjs 不存在";

            var localNode = Path.Combine(cfg.SnowlumaDir, "node.exe");
            var nodeExe = File.Exists(localNode)
                ? localNode
                : (!string.IsNullOrWhiteSpace(cfg.NodeExe) && File.Exists(cfg.NodeExe) ? cfg.NodeExe : "node");

            var psi = new ProcessStartInfo
            {
                FileName = "cmd.exe",
                Arguments = $"/d /s /c \"\"{nodeExe}\" index.mjs >> auto-out.log 2>&1\"",
                WorkingDirectory = cfg.SnowlumaDir,
                UseShellExecute = false,
                CreateNoWindow = true,
            };
            if (Process.Start(psi) == null) return "SnowLuma 启动失败";
            return killed ? "SnowLuma 已重启" : "SnowLuma 已启动";
        }
        catch (Exception ex) { return "SnowLuma 重启失败：" + ex.Message; }
    }

    public static string FormatBridgeJson(string raw, string okFallback, string errPrefix)
    {
        if (string.IsNullOrWhiteSpace(raw)) return okFallback;
        var t = raw.Trim();
        if (!t.StartsWith("{")) return t;
        try
        {
            var j = JsonNode.Parse(t);
            var ok = j?["ok"]?.GetValue<bool>() ?? true;
            var err = j?["error"]?.ToString();
            var note = j?["note"]?.ToString();
            var msg = j?["message"]?.ToString();
            if (!ok) return string.IsNullOrWhiteSpace(err) ? errPrefix : errPrefix + "：" + err;
            if (!string.IsNullOrWhiteSpace(note)) return note;
            if (!string.IsNullOrWhiteSpace(msg)) return msg;
            return okFallback;
        }
        catch { return okFallback; }
    }

    public static string Wake()
    {
        var ownerKey = ConfigStore.Current.OwnerKey;
        if (string.IsNullOrEmpty(ownerKey)) return "请先在「环境」页配置管理员 QQ";
        var raw = PostBridge("/api/socialV2/wake", JsonSerializer.Serialize(new { key = ownerKey, reason = "launcher" }));
        return FormatBridgeJson(raw, "已提醒伙伴醒来查看消息", "叫醒失败");
    }

    public static string Comfy(string action)
    {
        var cfg = ConfigStore.Current;
        var ownerKey = cfg.OwnerKey;
        if (string.IsNullOrEmpty(ownerKey)) return "请先在「环境」页配置管理员 QQ";
        var token = "";
        try
        {
            var j = Probe.ReadJson(Path.Combine(cfg.StateDir, "social-v2.json"));
            token = (string)(j?["conversations"]?[ownerKey]?["agentToken"] ?? "");
        }
        catch { }
        return PostBridge("/api/socialV2/comfy", JsonSerializer.Serialize(new { key = ownerKey, token, action }));
    }

    public static string ComfyStartWithProgress(Action<string, int> report)
    {
        var cfg = ConfigStore.Current;
        if (string.IsNullOrEmpty(cfg.OwnerKey)) return "请先在「环境」页配置管理员 QQ";
        report("正在请求启动 ComfyUI…", 10);
        // 若用户刚点了重启桥接，先等桥接端口就绪（最多 10 秒）
        var waitBridge = Stopwatch.StartNew();
        while (!Probe.TcpAsync(cfg.Ports.Bridge, 350).GetAwaiter().GetResult() && waitBridge.ElapsedMilliseconds < 10000)
        {
            Thread.Sleep(500);
        }
        var raw = Comfy("start");
        string note = "", err = "";
        bool ok = false;
        try
        {
            var j = JsonNode.Parse(raw);
            ok = j?["ok"]?.GetValue<bool>() ?? false;
            note = j?["note"]?.ToString() ?? "";
            err = j?["error"]?.ToString() ?? "";
        }
        catch { }
        if (!ok)
        {
            report("启动失败", 100);
            return string.IsNullOrWhiteSpace(err) ? "ComfyUI 启动失败" : "ComfyUI 启动失败：" + err;
        }
        if (note.Contains("本来就开着"))
        {
            report("ComfyUI 已在运行", 100);
            return "ComfyUI 本来就开着";
        }
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < 120000)
        {
            if (Probe.TcpAsync(cfg.Ports.Comfyui, 500).GetAwaiter().GetResult())
            {
                report("ComfyUI 已就绪", 100);
                return "ComfyUI 已启动并就绪";
            }
            var sec = Math.Max(1, (int)(sw.ElapsedMilliseconds / 1000));
            var pct = Math.Min(92, 14 + (int)(sw.ElapsedMilliseconds * 78 / 90000));
            report($"ComfyUI 启动中（已用 {sec} 秒）…", pct);
            Thread.Sleep(1800);
        }
        report("仍在后台加载模型", 100);
        return "ComfyUI 仍在后台加载模型，请稍候留意状态";
    }

    public static string ComfyStopWithProgress(Action<string, int> report)
    {
        var cfg = ConfigStore.Current;
        if (string.IsNullOrEmpty(cfg.OwnerKey)) return "请先在「环境」页配置管理员 QQ";
        report("正在停止 ComfyUI…", 35);
        var raw = Comfy("stop");
        string note = "", err = "";
        bool ok = false;
        try
        {
            var j = JsonNode.Parse(raw);
            ok = j?["ok"]?.GetValue<bool>() ?? false;
            note = j?["note"]?.ToString() ?? "";
            err = j?["error"]?.ToString() ?? "";
        }
        catch { }
        if (!ok)
        {
            report("停止失败", 100);
            return string.IsNullOrWhiteSpace(err) ? "ComfyUI 停止失败" : "ComfyUI 停止失败：" + err;
        }
        if (note.Contains("本来就没开"))
        {
            report("ComfyUI 未在运行", 100);
            return "ComfyUI 本来就没开";
        }
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < 8000)
        {
            if (!Probe.TcpAsync(cfg.Ports.Comfyui, 350).GetAwaiter().GetResult()) break;
            report("等待显存释放…", Math.Min(90, 50 + (int)(sw.ElapsedMilliseconds / 150)));
            Thread.Sleep(500);
        }
        report("ComfyUI 已停止", 100);
        return "ComfyUI 已停止";
    }

    public static string RestartComfyWithProgress(Action<string, int> report)
    {
        var cfg = ConfigStore.Current;
        if (string.IsNullOrEmpty(cfg.OwnerKey)) return "请先在「环境」页配置管理员 QQ";
        var waitBridge = Stopwatch.StartNew();
        while (!Probe.TcpAsync(cfg.Ports.Bridge, 350).GetAwaiter().GetResult() && waitBridge.ElapsedMilliseconds < 10000)
        {
            Thread.Sleep(500);
        }
        report("正在停止 ComfyUI…", 15);
        Comfy("stop");
        var stopSw = Stopwatch.StartNew();
        while (stopSw.ElapsedMilliseconds < 10000)
        {
            if (!Probe.TcpAsync(cfg.Ports.Comfyui, 350).GetAwaiter().GetResult()) break;
            var pct = Math.Min(32, 15 + (int)(stopSw.ElapsedMilliseconds * 17 / 10000));
            report("等待显存释放…", pct);
            Thread.Sleep(450);
        }
        Thread.Sleep(600);
        report("正在重新启动 ComfyUI…", 38);
        var raw = Comfy("start");
        string err = "";
        bool ok = false;
        try
        {
            var j = JsonNode.Parse(raw);
            ok = j?["ok"]?.GetValue<bool>() ?? false;
            err = j?["error"]?.ToString() ?? "";
        }
        catch { }
        if (!ok)
        {
            Probe.ResetCache();
            report("重启失败", 100);
            return string.IsNullOrWhiteSpace(err) ? "ComfyUI 重启失败" : "ComfyUI 重启失败：" + err;
        }
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < 120000)
        {
            if (Probe.TcpAsync(cfg.Ports.Comfyui, 500).GetAwaiter().GetResult())
            {
                Probe.ResetCache();
                report("ComfyUI 已重启就绪", 100);
                return "ComfyUI 已重启并就绪";
            }
            var sec = Math.Max(1, (int)(sw.ElapsedMilliseconds / 1000));
            var pct = Math.Min(94, 42 + (int)(sw.ElapsedMilliseconds * 52 / 90000));
            report($"ComfyUI 重启中（已用 {sec} 秒）…", pct);
            Thread.Sleep(1800);
        }
        Probe.ResetCache();
        report("仍在后台加载模型", 100);
        return "ComfyUI 仍在后台加载模型，请稍候留意状态";
    }

    public static string BackupWithProgress(Action<string, int> report)
    {
        var script = ConfigStore.Current.BackupScript;
        if (string.IsNullOrWhiteSpace(script) || !File.Exists(script))
            return "未配置备份脚本";
        var workDir = Path.GetDirectoryName(script) ?? ConfigStore.Current.BotDir;
        var ext = Path.GetExtension(script).ToLowerInvariant();
        ProcessStartInfo psi;
        if (ext is ".mjs" or ".js")
        {
            var nodeExe = !string.IsNullOrWhiteSpace(ConfigStore.Current.NodeExe) && File.Exists(ConfigStore.Current.NodeExe)
                ? ConfigStore.Current.NodeExe
                : "node";
            psi = new ProcessStartInfo(nodeExe, $"\"{script}\"")
            {
                WorkingDirectory = string.IsNullOrEmpty(ConfigStore.Current.BotDir) ? workDir : ConfigStore.Current.BotDir,
                UseShellExecute = false,
                CreateNoWindow = true,
            };
        }
        else if (ext == ".ps1")
        {
            psi = new ProcessStartInfo("powershell", $"-NoProfile -ExecutionPolicy Bypass -File \"{script}\"")
            {
                WorkingDirectory = workDir,
                UseShellExecute = false,
                CreateNoWindow = true,
            };
        }
        else
        {
            psi = new ProcessStartInfo(script)
            {
                WorkingDirectory = workDir,
                UseShellExecute = true,
            };
        }
        try
        {
            report("正在打包备份数据…", 12);
            using var p = Process.Start(psi);
            if (p == null) return "备份进程启动失败";
            var sw = Stopwatch.StartNew();
            while (!p.WaitForExit(1500))
            {
                var sec = Math.Max(1, (int)(sw.ElapsedMilliseconds / 1000));
                var pct = Math.Min(92, 15 + (int)(sw.ElapsedMilliseconds * 75 / 60000));
                report($"正在备份数据（已用 {sec} 秒）…", pct);
                if (sw.ElapsedMilliseconds >= 180000)
                {
                    report("备份仍在后台继续", 100);
                    return "备份仍在后台继续，请稍后查看";
                }
            }
            report(p.ExitCode == 0 ? "备份已完成" : "备份结束（有警告）", 100);
            return p.ExitCode == 0 ? "备份已完成" : $"备份退出码 {p.ExitCode}";
        }
        catch (Exception ex)
        {
            report("备份失败", 100);
            return "备份失败：" + ex.Message;
        }
    }

    public static string LogTail(int lines = 200)
    {
        var cfg = ConfigStore.Current;
        try
        {
            var candidates = new[]
            {
                string.IsNullOrEmpty(cfg.BridgeDir) ? "" : Path.Combine(cfg.BridgeDir, "auto-out.log"),
                string.IsNullOrEmpty(cfg.StateDir) ? "" : Path.Combine(cfg.StateDir, "bridge.log"),
            };
            var path = candidates.FirstOrDefault(p => !string.IsNullOrEmpty(p) && File.Exists(p));
            if (string.IsNullOrEmpty(path)) return "(暂无日志文件；请确认已在「环境」页配置 qq-bridge 目录)";
            using var fs2 = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            var len = fs2.Length;
            var take = Math.Min(len, 120000);
            fs2.Seek(len - take, SeekOrigin.Begin);
            var text = new StreamReader(fs2, Encoding.UTF8).ReadToEnd();
            var arr = text.Split('\n');
            int start = (len > take && arr.Length > 1) ? 1 : 0;
            return string.Join("\n", arr.Skip(Math.Max(start, arr.Length - lines - 1)));
        }
        catch (Exception ex) { return "(读日志失败: " + ex.Message + ")"; }
    }

    public static void OpenUrl(string url)
    {
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { }
    }

    public static void OpenFolder(string path)
    {
        if (string.IsNullOrWhiteSpace(path) || !Directory.Exists(path)) return;
        try { Process.Start(new ProcessStartInfo("explorer.exe", "\"" + path + "\"") { UseShellExecute = true }); } catch { }
    }
}

internal static class Native
{
    [System.Runtime.InteropServices.DllImport("gdi32.dll")]
    public static extern IntPtr CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    public static extern int SetWindowRgn(IntPtr hwnd, IntPtr rgn, bool redraw);
    [System.Runtime.InteropServices.DllImport("dwmapi.dll")]
    public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT p);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int vKey);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hwnd);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    public static extern bool ReleaseCapture();
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    public static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    [System.Runtime.InteropServices.DllImport("kernel32.dll")]
    public static extern bool AttachConsole(int dwProcessId);

    public struct POINT { public int X, Y; }

    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    public struct MINMAXINFO
    {
        public POINT ptReserved;
        public POINT ptMaxSize;
        public POINT ptMaxPosition;
        public POINT ptMinTrackSize;
        public POINT ptMaxTrackSize;
    }
}

internal sealed class MainForm : Form
{
    public static bool DemoMode = false;
    private readonly WebView2 _web = new() { Dock = DockStyle.None };
    private bool _dragging;
    private NotifyIcon _tray;
    private bool _reallyExit;
    private readonly System.Windows.Forms.Timer _timer = new() { Interval = 3000 };
    private readonly string _uiDir;
    private int _statusInFlight;

    private string _uiBackupNotice = "";
    private bool _startupNoticesSent;

    public MainForm()
    {
        var appName = ConfigStore.Current.AppName;
        Text = DemoMode ? $"{appName} · 效果测试版（按钮无实际功能）" : appName;
        var dpi = 1.0;
        try
        {
            using var g = Graphics.FromHwnd(IntPtr.Zero);
            if (g.DpiX >= 96f) dpi = g.DpiX / 96.0;
        }
        catch { }
        var wa = Screen.PrimaryScreen.WorkingArea;
        int targetW = (int)Math.Round(1260 * dpi);
        int targetH = (int)Math.Round(820 * dpi);
        int margin = (int)Math.Round(64 * dpi);
        Width = Math.Min(wa.Width - 24, Math.Min(targetW, Math.Max((int)Math.Round(1020 * dpi), wa.Width - margin)));
        Height = Math.Min(wa.Height - 24, Math.Min(targetH, Math.Max((int)Math.Round(680 * dpi), wa.Height - margin)));
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(20, 18, 24);
        DoubleBuffered = true;
        _web.DefaultBackgroundColor = Color.FromArgb(20, 18, 24);
        AutoScaleMode = AutoScaleMode.None;
        FormBorderStyle = FormBorderStyle.None;
        MinimumSize = new Size(Math.Min(wa.Width - 40, (int)Math.Round(860 * dpi)), Math.Min(wa.Height - 40, (int)Math.Round(560 * dpi)));
        try
        {
            var exePath = Environment.ProcessPath;
            if (!string.IsNullOrEmpty(exePath))
                Icon = Icon.ExtractAssociatedIcon(exePath);
        }
        catch { }
        Controls.Add(_web);
        _web.Bounds = ClientRectangle;
        try
        {
            int dark = 1;
            Native.DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
            Native.DwmSetWindowAttribute(Handle, 19, ref dark, sizeof(int));
            int caption = 0x00181214;
            Native.DwmSetWindowAttribute(Handle, 35, ref caption, sizeof(int));
            int textcolor = 0x00E6E0E9;
            Native.DwmSetWindowAttribute(Handle, 36, ref textcolor, sizeof(int));
        }
        catch { }

        Load += (_, _) => { ApplyRoundRegion(); ApplyBorderColor(true); };
        _uiDir = Path.Combine(AppContext.BaseDirectory, DemoMode ? "ui-demo" : "ui");
        _uiBackupNotice = ExtractUi(_uiDir);
        if (!DemoMode) BuildTray();
        InitAsync();
    }

    private void BuildTray()
    {
        try
        {
            Icon ico = null;
            try
            {
                var exePath = Environment.ProcessPath;
                if (!string.IsNullOrEmpty(exePath)) ico = Icon.ExtractAssociatedIcon(exePath);
            }
            catch { }
            ico ??= MakeIcon(ConfigStore.Current.AppName);
            _tray = new NotifyIcon
            {
                Icon = ico,
                Text = ConfigStore.Current.AppName,
                Visible = true,
            };
            var menu = new ContextMenuStrip();
            menu.Items.Add("显示主窗口", null, (_, _) => ShowFromTray());
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出", null, (_, _) => { _reallyExit = true; Close(); });
            _tray.MouseUp += (_, e) => { if (e.Button == MouseButtons.Right) ShowTrayMenu(menu); };
            _tray.DoubleClick += (_, _) => ShowFromTray();
        }
        catch { }
    }

    private static void ShowTrayMenu(ContextMenuStrip menu)
    {
        try
        {
            if (!Native.GetCursorPos(out var p)) return;
            menu.Show(new Point(p.X, p.Y));
            Native.SetForegroundWindow(menu.Handle);
        }
        catch { }
    }

    private static Icon MakeIcon(string appName)
    {
        var bmp = new Bitmap(32, 32);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using var bg = new SolidBrush(Color.FromArgb(124, 108, 245));
            g.FillEllipse(bg, 0, 0, 31, 31);
            using var fg = new SolidBrush(Color.White);
            using var font = new Font("Microsoft YaHei UI", 17, FontStyle.Bold, GraphicsUnit.Pixel);
            var ch = string.IsNullOrWhiteSpace(appName) ? "醒" : appName.Substring(0, 1);
            var sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
            g.DrawString(ch, font, fg, new RectangleF(0, 1, 32, 30), sf);
        }
        return Icon.FromHandle(bmp.GetHicon());
    }

    internal void ShowFromTray()
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        ShowInTaskbar = true;
        _web.Visible = true;
        Show();
        WindowState = FormWindowState.Normal;

        var wa = Screen.PrimaryScreen.WorkingArea;
        if (Left + Width < wa.Left + 80 || Top + Height < wa.Top + 80 ||
            Left > wa.Right - 80 || Top > wa.Bottom - 80)
        {
            Left = wa.Left + (wa.Width - Width) / 2;
            Top = wa.Top + (wa.Height - Height) / 2;
        }

        Activate();
        BringToFront();
        ApplyRoundRegion();
        PushVisibilityState(false);
        if (!DemoMode)
        {
            _timer.Start();
            PushStatus();
        }
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        if (WindowState == FormWindowState.Normal) { ApplyRoundRegion(); Activate(); }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!DemoMode && !_reallyExit)
        {
            e.Cancel = true;
            HideToTray();
            return;
        }
        if (_tray != null) { _tray.Visible = false; _tray.Dispose(); }
        base.OnFormClosing(e);
    }

    private static string ExtractUi(string dir)
    {
        Directory.CreateDirectory(dir);
        var cacheDir = Path.Combine(AppContext.BaseDirectory, DemoMode ? "cache-demo" : "cache");
        try { Directory.CreateDirectory(cacheDir); } catch { }
        var manifestPath = Path.Combine(cacheDir, "ui-manifest.json");
        var prevManifest = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        try
        {
            if (File.Exists(manifestPath))
            {
                var parsed = JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(manifestPath, Encoding.UTF8));
                if (parsed != null)
                {
                    foreach (var kv in parsed) prevManifest[kv.Key] = kv.Value;
                }
            }
        }
        catch { }

        var nextManifest = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var backedUp = new List<string>();
        var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
        var asm = typeof(MainForm).Assembly;
        foreach (var name in new[] { "index.html", "md3.css", "app.js", "material-symbols-rounded.woff2" })
        {
            var res = asm.GetManifestResourceNames()
                .FirstOrDefault(n => n.EndsWith(".ui." + name, StringComparison.OrdinalIgnoreCase)
                                  || n.EndsWith("." + name, StringComparison.OrdinalIgnoreCase));
            if (res == null) continue;
            byte[] newBytes;
            using (var s = asm.GetManifestResourceStream(res))
            using (var ms = new MemoryStream())
            {
                s.CopyTo(ms);
                newBytes = ms.ToArray();
            }
            var newHash = Convert.ToHexString(SHA256.HashData(newBytes));
            nextManifest[name] = newHash;

            var destPath = Path.Combine(dir, name);
            if (File.Exists(destPath))
            {
                try
                {
                    var diskHash = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(destPath)));
                    if (string.Equals(diskHash, newHash, StringComparison.OrdinalIgnoreCase))
                        continue;
                    if (prevManifest.TryGetValue(name, out var prevHash)
                        && !string.Equals(diskHash, prevHash, StringComparison.OrdinalIgnoreCase))
                    {
                        var bakDir = Path.Combine(AppContext.BaseDirectory, "backups", "ui-" + stamp);
                        Directory.CreateDirectory(bakDir);
                        File.Copy(destPath, Path.Combine(bakDir, name), overwrite: true);
                        backedUp.Add(name);
                    }
                }
                catch { }
            }
            File.WriteAllBytes(destPath, newBytes);
        }
        try
        {
            File.WriteAllText(manifestPath, JsonSerializer.Serialize(nextManifest), Encoding.UTF8);
        }
        catch { }

        return backedUp.Count > 0 && !DemoMode
            ? $"检测到手改过界面文件（{string.Join("、", backedUp)}），已备份至 backups\\ui-{stamp}\\"
            : "";
    }

    private async void InitAsync()
    {
        try
        {
            try { Application.OleRequired(); } catch { }
            var opt = new CoreWebView2EnvironmentOptions();
            var cacheDir = Path.Combine(AppContext.BaseDirectory, DemoMode ? "cache-demo" : "cache");
            Directory.CreateDirectory(cacheDir);
            var env = await CoreWebView2Environment.CreateAsync(null, cacheDir, opt).ConfigureAwait(true);
            await _web.EnsureCoreWebView2Async(env).ConfigureAwait(true);
            _web.CoreWebView2.Settings.AreDevToolsEnabled = false;
            _web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            _web.CoreWebView2.Settings.IsStatusBarEnabled = false;
            _web.CoreWebView2.Settings.IsNonClientRegionSupportEnabled = false;
            _web.CoreWebView2.WebMessageReceived += OnWebMessage;
            var startUri = new Uri(Path.Combine(_uiDir, "index.html")).AbsoluteUri + (DemoMode ? "?demo=1" : "");
            _web.CoreWebView2.Navigate(startUri);

            if (!DemoMode)
            {
                Updater.CleanupPreviousUpdate();
                _timer.Tick += (_, _) => PushStatus();
                _timer.Start();
                _ = Task.Delay(1500).ContinueWith(_ =>
                {
                    if (IsDisposed) return;
                    var prevErr = Updater.ConsumePreviousUpdateError();
                    if (!string.IsNullOrWhiteSpace(prevErr))
                        PostUiJson(new { type = "updateError", text = prevErr });
                    if (!_startupNoticesSent)
                    {
                        _startupNoticesSent = true;
                        if (!string.IsNullOrWhiteSpace(_uiBackupNotice))
                            PostUiJson(new { type = "hostNotice", text = _uiBackupNotice });
                        if (!string.IsNullOrWhiteSpace(ConfigStore.LoadWarning))
                            PostUiJson(new { type = "hostNotice", text = ConfigStore.LoadWarning });
                    }
                });
                _ = Task.Delay(5000).ContinueWith(_ => { if (!IsDisposed) CheckUpdateAsync(silent: true); });
            }
        }
        catch (Exception ex)
        {
            Program.Lifecycle("WebView2 初始化失败: " + ex);
            MessageBox.Show("界面初始化失败：\n" + ex.Message + "\n\n日志见 cache\\lifecycle.log", ConfigStore.Current.AppName);
        }
    }

    protected override void WndProc(ref Message m)
    {
        const int WM_GETMINMAXINFO = 0x0024;
        if (m.Msg == WM_GETMINMAXINFO && m.HWnd != IntPtr.Zero)
        {
            base.WndProc(ref m);
            var screen = Screen.FromHandle(m.HWnd);
            var wa = screen.WorkingArea;
            var mon = screen.Bounds;
            var mmi = System.Runtime.InteropServices.Marshal.PtrToStructure<Native.MINMAXINFO>(m.LParam);
            mmi.ptMaxPosition.X = wa.Left - mon.Left;
            mmi.ptMaxPosition.Y = wa.Top - mon.Top;
            mmi.ptMaxSize.X = wa.Width;
            mmi.ptMaxSize.Y = wa.Height;
            System.Runtime.InteropServices.Marshal.StructureToPtr(mmi, m.LParam, true);
            m.Result = IntPtr.Zero;
            return;
        }
        base.WndProc(ref m);
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            const int WS_MINIMIZEBOX = 0x00020000;
            const int WS_MAXIMIZEBOX = 0x00010000;
            cp.Style |= WS_MINIMIZEBOX | WS_MAXIMIZEBOX;
            return cp;
        }
    }

    private void PushWindowState()
    {
        try
        {
            if (!IsDisposed && _web.CoreWebView2 != null)
            {
                var max = WindowState == FormWindowState.Maximized ? "true" : "false";
                _web.CoreWebView2.PostWebMessageAsJson("{\"type\":\"windowState\",\"maximized\":" + max + "}");
            }
        }
        catch { }
    }

    private void PushVisibilityState(bool hidden)
    {
        try
        {
            if (!IsDisposed && _web.CoreWebView2 != null)
            {
                _web.CoreWebView2.PostWebMessageAsJson("{\"type\":\"visibility\",\"hidden\":" + (hidden ? "true" : "false") + "}");
            }
        }
        catch { }
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        try
        {
            if (WindowState == FormWindowState.Minimized)
            {
                PushVisibilityState(true);
                return;
            }
            PushVisibilityState(false);
            _web.Bounds = ClientRectangle;
            PushWindowState();
            if (_dragging) return;
            ApplyRoundRegion();
        }
        catch { }
    }

    private void PushStatus()
    {
        if (_web.CoreWebView2 == null) return;
        if (Interlocked.Exchange(ref _statusInFlight, 1) != 0) return;
        var wv = _web.CoreWebView2;
        Task.Run(() =>
        {
            try
            {
                var json = Probe.BuildStatus();
                try { File.WriteAllText(Path.Combine(AppContext.BaseDirectory, "cache", "status.json"), json); } catch { }
                try
                {
                    if (!IsDisposed && IsHandleCreated)
                    {
                        BeginInvoke(new Action(() =>
                        {
                            try { if (!IsDisposed) wv.PostWebMessageAsJson("{\"type\":\"status\",\"data\":" + json + "}"); } catch { }
                        }));
                    }
                }
                catch { }
            }
            catch (Exception ex)
            {
                try { File.AppendAllText(Path.Combine(AppContext.BaseDirectory, "cache", "error.txt"), DateTime.Now.ToString("HH:mm:ss ") + ex + "\n\n"); } catch { }
            }
            finally
            {
                Interlocked.Exchange(ref _statusInFlight, 0);
            }
        });
    }

    private void PushConfig()
    {
        if (IsDisposed || _web.CoreWebView2 == null) return;
        try
        {
            var payload = new JsonObject
            {
                ["type"] = "config",
                ["data"] = JsonSerializer.SerializeToNode(ConfigStore.Current, ConfigStore.JsonOpts),
                ["report"] = JsonSerializer.SerializeToNode(ConfigStore.LastReport, ConfigStore.JsonOpts),
                ["features"] = DemoMode
                    ? Probe.ResolveFeatureFlags(ConfigStore.Current, ConfigStore.LastReport, comfyUp: true, ttsUp: false, sleepPresent: true)
                    : null,
            };
            _web.CoreWebView2.PostWebMessageAsJson(payload.ToJsonString());
        }
        catch { }
    }

    private string SaveConfigFromMessage(string raw)
    {
        try
        {
            var msg = JsonNode.Parse(raw);
            var cfgNode = msg?["config"];
            if (cfgNode == null) return "配置数据无效";
            var next = JsonSerializer.Deserialize<AppConfig>(cfgNode.ToJsonString(), ConfigStore.JsonOpts);
            if (next == null) return "配置解析失败";

            if (DemoMode)
            {
                ConfigStore.ApplyInMemory(next);
                Text = $"{ConfigStore.Current.AppName} · 效果测试版（按钮无实际功能）";
                PushConfig();
                return "演示模式：已在内存中应用配置（未写入磁盘）";
            }

            ConfigStore.Save(next);
            Probe.ResetCache();
            Text = ConfigStore.Current.AppName;
            if (_tray != null) _tray.Text = ConfigStore.Current.AppName;
            PushConfig();
            PushStatus();
            return "配置已保存并应用";
        }
        catch (Exception ex)
        {
            return "保存配置失败：" + ex.Message;
        }
    }

    private string RedetectConfig()
    {
        var wv = _web.CoreWebView2;
        Task.Run(() =>
        {
            try
            {
                var (detected, report) = AutoDetector.Detect(ConfigStore.Current, overwriteExisting: true);
                if (!IsDisposed && IsHandleCreated)
                {
                    BeginInvoke(new Action(() =>
                    {
                        if (IsDisposed || wv == null) return;
                        if (DemoMode) ConfigStore.ApplyInMemory(detected);
                        else ConfigStore.Save(detected);
                        Probe.ResetCache();
                        Text = DemoMode ? $"{ConfigStore.Current.AppName} · 效果测试版（按钮无实际功能）" : ConfigStore.Current.AppName;
                        if (_tray != null) _tray.Text = ConfigStore.Current.AppName;
                        PushConfig();
                        if (!DemoMode) PushStatus();
                        try
                        {
                            var foundCount = report.Fields.Values.Count(f => f.Found);
                            wv.PostWebMessageAsJson(JsonSerializer.Serialize(new
                            {
                                type = "result",
                                action = "redetectConfig",
                                text = $"已重新嗅探：识别 {foundCount}/{report.Fields.Count} 项",
                            }));
                        }
                        catch { }
                    }));
                }
            }
            catch (Exception ex)
            {
                try { wv?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "result", action = "redetectConfig", text = "嗅探失败：" + ex.Message })); } catch { }
            }
        });
        return "正在扫描本机环境…";
    }

    private string BrowseFolder(string raw)
    {
        try
        {
            var j = JsonNode.Parse(raw);
            var field = (string)j?["field"] ?? "";
            var initial = (string)j?["initial"] ?? "";
            using var dlg = new FolderBrowserDialog
            {
                Description = "选择目录",
                UseDescriptionForTitle = true,
            };
            if (!string.IsNullOrWhiteSpace(initial) && Directory.Exists(initial))
                dlg.InitialDirectory = initial;
            if (dlg.ShowDialog(this) == DialogResult.OK && !string.IsNullOrWhiteSpace(dlg.SelectedPath))
            {
                if (!IsDisposed && _web.CoreWebView2 != null)
                {
                    _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
                    {
                        type = "pickedPath",
                        field,
                        path = dlg.SelectedPath,
                    }));
                }
                return "ok";
            }
        }
        catch { }
        return "";
    }

    private string BrowseFile(string raw)
    {
        try
        {
            var j = JsonNode.Parse(raw);
            var field = (string)j?["field"] ?? "";
            var initial = (string)j?["initial"] ?? "";
            var filter = (string)j?["filter"] ?? "所有文件 (*.*)|*.*";
            using var dlg = new OpenFileDialog { Filter = filter };
            if (!string.IsNullOrWhiteSpace(initial))
            {
                var dir = File.Exists(initial) ? Path.GetDirectoryName(initial) : (Directory.Exists(initial) ? initial : "");
                if (!string.IsNullOrEmpty(dir)) dlg.InitialDirectory = dir;
            }
            if (dlg.ShowDialog(this) == DialogResult.OK && !string.IsNullOrWhiteSpace(dlg.FileName))
            {
                if (!IsDisposed && _web.CoreWebView2 != null)
                {
                    _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
                    {
                        type = "pickedPath",
                        field,
                        path = dlg.FileName,
                    }));
                }
                return "ok";
            }
        }
        catch { }
        return "";
    }

    private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try { HandleWebMessage(sender, e); }
        catch (Exception ex)
        {
            try { File.AppendAllText(Path.Combine(AppContext.BaseDirectory, "cache", "error.txt"), DateTime.Now.ToString("HH:mm:ss ") + "OnWebMessage: " + ex + Environment.NewLine); } catch { }
        }
    }

    private void HandleWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        JsonNode msgNode;
        string action;
        try
        {
            msgNode = JsonNode.Parse(e.WebMessageAsJson);
            action = msgNode?["action"]?.ToString() ?? "";
        }
        catch { return; }

        if (DemoMode)
        {
            string demoRes = action switch
            {
                "refresh" => "ok",
                "getConfig" => SendConfigHelper(),
                "redetectConfig" => RedetectConfig(),
                "saveConfig" => SaveConfigFromMessage(e.WebMessageAsJson),
                "browseFolder" => BrowseFolder(e.WebMessageAsJson),
                "browseFile" => BrowseFile(e.WebMessageAsJson),
                "checkUpdate" => SendDemoUpdateInfo(),
                "applyUpdate" => "演示模式不支持在线更新",
                "openReleases" => Open(Updater.ReleasesUrl, "已打开 Releases 页面"),
                "railWidth" => "ok",
                "theme" => ApplyTitleTheme(e.WebMessageAsJson),
                "cycleTheme" => CycleTheme(),
                "dragStart" => DragStart(e.WebMessageAsJson),
                "resizeStart" => ResizeStart(e.WebMessageAsJson),
                "min" => MinimizeSelf(),
                "max" => ToggleMaxSelf(),
                "close" => CloseSelf(),
                "jsError" => LogJsError(e.WebMessageAsJson),
                "getSchedule" => "",
                "schedAddTodo" or "schedUpdateTodo" or "schedToggleTodo" or "schedDeleteTodo" or "schedDeleteHistory" => "",
                _ => "测试版：仅演示效果，未执行真实操作",
            };
            if (IsDisposed || _web.CoreWebView2 == null) return;
            if (!string.IsNullOrEmpty(demoRes))
                _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "result", action, text = demoRes }));
            if (action == "refresh")
            {
                PushAppVersion();
                PushWindowState();
                PushConfig();
                _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "hostAccent", systemAccent = Probe.ReadSystemAccentHex() }));
            }
            return;
        }

        var cfg = ConfigStore.Current;
        string result = action switch
        {
            "restartBridge" => RunWithProgress(action, Actions.RestartBridgeWithProgress),
            "restartAll" => RunWithProgress(action, Actions.RestartAll2),
            "stopAll" => RunWithProgress(action, r => Actions.StopAll(r, msgNode?["closeDsh"]?.GetValue<bool>() ?? false)),
            "bridgeStart" => RunWithProgress(action, Actions.StartBridgeWithProgress),
            "bridgeStop" => RunWithProgress(action, Actions.StopBridgeWithProgress),
            "dshStart" => RunWithProgress(action, Actions.StartDshWithProgress),
            "dshStop" => RunWithProgress(action, Actions.StopDshWithProgress),
            "dshRestart" => RunWithProgress(action, Actions.RestartDshWithProgress),
            "slStart" => RunWithProgress(action, Actions.StartSnowlumaWithProgress),
            "slStop" => RunWithProgress(action, Actions.StopSnowlumaWithProgress),
            "slRestart" => RunWithProgress(action, Actions.RestartSnowlumaWithProgress),
            "wake" => Actions.Wake(),
            "comfyStart" => RunWithProgress(action, Actions.ComfyStartWithProgress),
            "comfyStop" => RunWithProgress(action, Actions.ComfyStopWithProgress),
            "comfyRestart" => RunWithProgress(action, Actions.RestartComfyWithProgress),
            "backup" => RunWithProgress(action, Actions.BackupWithProgress),
            "openDsh" => (msgNode?["target"]?.ToString() == "web")
                ? Open($"http://127.0.0.1:{cfg.Ports.Dsh}", "已打开 DSH 网页控制台")
                : Actions.OpenDshDesktopOrWeb(),
            "openBridge" => Open($"http://127.0.0.1:{cfg.Ports.Bridge}", "已打开桥接控制台"),
            "openSnowluma" => Open($"http://127.0.0.1:{cfg.Ports.SnowlumaWeb}", "已打开 SnowLuma 控制台"),
            "openFolder" => OpenFolder(cfg.BridgeDir),
            "log" => Actions.LogTail(200),
            "getConfig" => SendConfigHelper(),
            "redetectConfig" => RedetectConfig(),
            "saveConfig" => SaveConfigFromMessage(e.WebMessageAsJson),
            "browseFolder" => BrowseFolder(e.WebMessageAsJson),
            "browseFile" => BrowseFile(e.WebMessageAsJson),
            "checkUpdate" => CheckUpdateAsync(ParseSilentFlag(e.WebMessageAsJson)),
            "applyUpdate" => ApplyUpdateAsync(),
            "openReleases" => Open(Updater.LatestHtmlUrl, "已打开 Releases 页面"),
            "refresh" => "ok",
            "railWidth" => "ok",
            "theme" => ApplyTitleTheme(e.WebMessageAsJson),
            "cycleTheme" => CycleTheme(),
            "dragStart" => DragStart(e.WebMessageAsJson),
            "resizeStart" => ResizeStart(e.WebMessageAsJson),
            "min" => MinimizeSelf(),
            "max" => ToggleMaxSelf(),
            "close" => CloseSelf(),
            "jsError" => LogJsError(e.WebMessageAsJson),
            "getSchedule" => SendScheduleAsync(),
            "schedAddTodo" => RunSchedMutation(action, () => Actions.SchedAddTodo(msgNode)),
            "schedUpdateTodo" => RunSchedMutation(action, () => Actions.SchedUpdateTodo(msgNode)),
            "schedToggleTodo" => RunSchedMutation(action, () => Actions.SchedToggleTodo(msgNode)),
            "schedDeleteTodo" => RunSchedMutation(action, () => Actions.SchedDeleteTodo(msgNode)),
            "schedDeleteHistory" => RunSchedMutation(action, () => Actions.SchedDeleteHistory(msgNode)),
            _ => "未知操作",
        };
        if (IsDisposed || _web.CoreWebView2 == null) return;
        if (result != null)
            _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "result", action, text = result }));
        if (action == "refresh") { PushAppVersion(); PushWindowState(); PushConfig(); PushStatus(); }
    }

    private string SendConfigHelper()
    {
        PushConfig();
        return "";
    }

    private string SendScheduleAsync()
    {
        Task.Run(() =>
        {
            try
            {
                var json = Probe.BuildSchedule();
                if (!IsDisposed && IsHandleCreated)
                {
                    BeginInvoke(new Action(() =>
                    {
                        try { if (!IsDisposed) _web.CoreWebView2?.PostWebMessageAsJson("{\"type\":\"schedule\",\"data\":" + json + "}"); } catch { }
                    }));
                }
            }
            catch { }
        });
        return null;
    }

    private string RunSchedMutation(string action, Func<(bool Ok, string Message, string FocusUid)> work)
    {
        Task.Run(() =>
        {
            (bool Ok, string Message, string FocusUid) res;
            try { res = work(); }
            catch (Exception ex) { res = (false, "操作失败：" + ex.Message, ""); }
            string schedJson = null;
            if (res.Ok)
            {
                try { schedJson = Probe.BuildSchedule(); } catch { }
            }
            try
            {
                if (!IsDisposed && IsHandleCreated)
                {
                    BeginInvoke(new Action(() =>
                    {
                        try
                        {
                            if (IsDisposed || _web.CoreWebView2 == null) return;
                            if (!string.IsNullOrEmpty(schedJson))
                                _web.CoreWebView2.PostWebMessageAsJson("{\"type\":\"schedule\",\"data\":" + schedJson + "}");
                            _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
                            {
                                type = "schedResult",
                                ok = res.Ok,
                                action,
                                message = res.Message,
                                focusUid = res.FocusUid,
                            }));
                        }
                        catch { }
                    }));
                }
            }
            catch { }
        });
        return null;
    }

    private void PostUiJson(object payload)
    {
        var json = JsonSerializer.Serialize(payload);
        try
        {
            if (!IsDisposed && IsHandleCreated)
            {
                BeginInvoke(new Action(() =>
                {
                    try { if (!IsDisposed) _web.CoreWebView2?.PostWebMessageAsJson(json); } catch { }
                }));
            }
        }
        catch { }
    }

    private void PushAppVersion()
    {
        try
        {
            if (!IsDisposed && _web.CoreWebView2 != null)
                _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
                {
                    type = "appVersion",
                    version = Updater.CurrentVersion,
                    buildFlavor = Updater.BuildFlavor,
                    isOfficial = Updater.IsOfficialBuild,
                    demo = DemoMode
                }));
        }
        catch { }
    }

    private static bool ParseSilentFlag(string raw)
    {
        try { return JsonNode.Parse(raw)?["silent"]?.GetValue<bool>() ?? false; }
        catch { return false; }
    }

    private string SendDemoUpdateInfo()
    {
        try
        {
            if (!IsDisposed && _web.CoreWebView2 != null)
                _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
                {
                    type = "updateInfo",
                    silent = false,
                    data = new
                    {
                        ok = true,
                        demo = true,
                        hasUpdate = false,
                        currentVersion = Updater.CurrentVersion,
                        htmlUrl = Updater.ReleasesUrl
                    }
                }));
        }
        catch { }
        return "";
    }

    private string CheckUpdateAsync(bool silent)
    {
        Task.Run(async () =>
        {
            var res = await Updater.CheckLatestAsync().ConfigureAwait(false);
            PostUiJson(new { type = "updateInfo", data = res, silent });
        });
        return null;
    }

    private string ApplyUpdateAsync()
    {
        if (!Updater.IsOfficialBuild)
        {
            PostUiJson(new { type = "updateError", text = "当前为定制构建，已禁止在线覆盖；请参考仓库 AGENTS.md 使用 Git 合并上游源码后重新编译。" });
            return null;
        }
        Task.Run(async () =>
        {
            var (ok, msg, stagedPath) = await Updater.DownloadAndStageAsync((text, pct) =>
                PostUiJson(new { type = "updateProgress", text, pct })).ConfigureAwait(false);
            if (!ok)
            {
                PostUiJson(new { type = "updateError", text = msg });
                return;
            }
            PostUiJson(new { type = "updateProgress", text = msg, pct = 100 });
            await Task.Delay(350).ConfigureAwait(false);
            try
            {
                Updater.LaunchReplacer(Environment.ProcessPath, stagedPath);
                if (!IsDisposed && IsHandleCreated)
                    BeginInvoke(new Action(ExitForUpdate));
            }
            catch (Exception ex)
            {
                PostUiJson(new { type = "updateError", text = "启动替换程序失败：" + ex.Message });
            }
        });
        return null;
    }

    private void ExitForUpdate()
    {
        try
        {
            _reallyExit = true;
            _timer.Stop();
            if (_tray != null)
            {
                _tray.Visible = false;
                _tray.Dispose();
            }
            try { if (_web != null && !_web.IsDisposed) _web.Dispose(); } catch { }
            Program.ReleaseMutexForUpdate();
            Close();
            _ = Task.Delay(1500).ContinueWith(_ => { try { Environment.Exit(0); } catch { } });
        }
        catch
        {
            try { Environment.Exit(0); } catch { }
        }
    }

    private string RunWithProgress(string action, Func<Action<string, int>, string> job)
    {
        void LogAction(string text)
        {
            try { File.AppendAllText(Path.Combine(AppContext.BaseDirectory, "cache", "action.log"), DateTime.Now.ToString("HH:mm:ss ") + text + Environment.NewLine); } catch { }
        }
        void PostUi(object payload)
        {
            var json = JsonSerializer.Serialize(payload);
            try
            {
                if (!IsDisposed && IsHandleCreated)
                {
                    BeginInvoke(new Action(() =>
                    {
                        try { if (!IsDisposed) _web.CoreWebView2?.PostWebMessageAsJson(json); } catch { }
                    }));
                }
            }
            catch { }
        }
        Task.Run(() =>
        {
            try
            {
                LogAction(action + " 开始");
                var result = job((text, pct) => PostUi(new { type = "progress", action, text, pct }));
                LogAction(action + " 结束：" + result);
                PostUi(new { type = "result", action, text = result });
            }
            catch (Exception ex)
            {
                LogAction(action + " 失败：" + ex);
                PostUi(new { type = "result", action, text = "失败：" + ex.Message });
            }
            finally
            {
                PushStatus();
            }
        });
        return null;
    }

    private static readonly string[] ThemeModes = { "auto", "light", "dark" };
    private int _themeIndex;

    private string CycleTheme()
    {
        _themeIndex = (_themeIndex + 1) % ThemeModes.Length;
        var mode = ThemeModes[_themeIndex];
        try
        {
            _ = _web.CoreWebView2.ExecuteScriptAsync("window.applyThemeFromHost && window.applyThemeFromHost('" + mode + "')");
        }
        catch { }
        return "主题：" + mode;
    }

    private void ApplyBorderColor(bool dark)
    {
        try
        {
            int none = unchecked((int)0xFFFFFFFE);
            Native.DwmSetWindowAttribute(Handle, 34, ref none, sizeof(int));
            int noBorder = 0;
            Native.DwmSetWindowAttribute(Handle, 37, ref noBorder, sizeof(int));
        }
        catch { }
    }

    private void ApplyRoundRegion()
    {
        try
        {
            if (WindowState == FormWindowState.Minimized || Width <= 0 || Height <= 0) return;
            if (Environment.OSVersion.Version.Build >= 22000)
            {
                int pref = WindowState == FormWindowState.Maximized ? 1 : 2;
                if (Native.DwmSetWindowAttribute(Handle, 33, ref pref, sizeof(int)) == 0) return;
            }
            if (WindowState == FormWindowState.Maximized)
            {
                Native.SetWindowRgn(Handle, IntPtr.Zero, true);
                return;
            }
            var dpi = DeviceDpi / 96.0;
            var r = (int)Math.Round(12 * dpi);
            var rgn = Native.CreateRoundRectRgn(0, 0, Width + 1, Height + 1, r * 2, r * 2);
            Native.SetWindowRgn(Handle, rgn, true);
        }
        catch { }
    }

    private string ResizeStart(string raw)
    {
        if (WindowState == FormWindowState.Maximized) return "max";
        var edge = "br";
        var i = raw.IndexOf("\"edge\":\"");
        if (i >= 0) { var s = raw.Substring(i + 8); edge = s.Substring(0, s.IndexOf('"')); }
        Native.GetCursorPos(out var start);
        var wx = Left; var wy = Top; var ww = Width; var wh = Height;
        var minW = MinimumSize.Width; var minH = MinimumSize.Height;
        var t = new System.Windows.Forms.Timer { Interval = 16 };
        t.Tick += (_, _) =>
        {
            if ((Native.GetAsyncKeyState(0x01) & 0x8000) == 0) { t.Stop(); t.Dispose(); return; }
            if (!Native.GetCursorPos(out var cur)) return;
            var dx = cur.X - start.X; var dy = cur.Y - start.Y;
            var x = wx; var y = wy; var w = ww; var h = wh;
            if (edge.Contains('l')) { x = wx + dx; w = ww - dx; }
            if (edge.Contains('r')) { w = ww + dx; }
            if (edge.Contains('t')) { y = wy + dy; h = wh - dy; }
            if (edge.Contains('b')) { h = wh + dy; }
            if (w < minW) { if (edge.Contains('l')) x = wx + ww - minW; w = minW; }
            if (h < minH) { if (edge.Contains('t')) y = wy + wh - minH; h = minH; }
            SetBounds(x, y, w, h);
        };
        t.Start();
        return "ok";
    }

    private string DragStart(string raw)
    {
        if (WindowState == FormWindowState.Maximized) return "max";
        BeginInvoke(new Action(() =>
        {
            try
            {
                if (IsDisposed) return;
                _dragging = true;
                Native.ReleaseCapture();
                Native.SendMessage(Handle, 0x00A1, (IntPtr)2, IntPtr.Zero); // WM_NCLBUTTONDOWN + HTCAPTION
            }
            catch { }
            finally
            {
                _dragging = false;
                ApplyRoundRegion();
            }
        }));
        return "";
    }

    private string MinimizeSelf() { WindowState = FormWindowState.Minimized; return "ok"; }

    private string ToggleMaxSelf()
    {
        WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
        _web.Bounds = ClientRectangle;
        PushWindowState();
        return "ok";
    }

    private string CloseSelf()
    {
        if (DemoMode) { _reallyExit = true; Close(); return "ok"; }
        HideToTray();
        return "ok";
    }

    private void HideToTray()
    {
        if (!Visible) return;
        if (!DemoMode) _timer.Stop();
        PushVisibilityState(true);
        _web.Visible = false;
        Hide();
        Program.Lifecycle("隐藏到托盘");
        try { _tray?.ShowBalloonTip(1800, ConfigStore.Current.AppName, "仍在后台运行，双击托盘图标可恢复窗口", ToolTipIcon.None); } catch { }
    }

    private string ApplyTitleTheme(string raw)
    {
        try
        {
            var node = JsonNode.Parse(raw);
            var dark = node?["dark"]?.GetValue<bool>() ?? true;
            var bgHex = node?["bg"]?.ToString();
            int r = dark ? 20 : 246, g = dark ? 18 : 242, b = dark ? 24 : 250;
            if (!string.IsNullOrEmpty(bgHex) && bgHex.StartsWith("#") && bgHex.Length == 7 &&
                int.TryParse(bgHex.Substring(1, 2), System.Globalization.NumberStyles.HexNumber, null, out var pr) &&
                int.TryParse(bgHex.Substring(3, 2), System.Globalization.NumberStyles.HexNumber, null, out var pg) &&
                int.TryParse(bgHex.Substring(5, 2), System.Globalization.NumberStyles.HexNumber, null, out var pb))
            {
                r = pr; g = pg; b = pb;
            }
            int v = dark ? 1 : 0;
            Native.DwmSetWindowAttribute(Handle, 20, ref v, sizeof(int));
            int cap = (b << 16) | (g << 8) | r;
            Native.DwmSetWindowAttribute(Handle, 35, ref cap, sizeof(int));
            var col = Color.FromArgb(r, g, b);
            BackColor = col;
            _web.DefaultBackgroundColor = col;
            ApplyBorderColor(dark);
        }
        catch { }
        return "ok";
    }

    private static string LogJsError(string raw)
    {
        try { File.AppendAllText(Path.Combine(AppContext.BaseDirectory, "cache", "jserror.txt"), DateTime.Now.ToString("HH:mm:ss ") + raw + "\n"); } catch { }
        return "";
    }

    private static string Open(string url, string msg) { Actions.OpenUrl(url); return msg; }

    private static string OpenFolder(string p)
    {
        if (string.IsNullOrWhiteSpace(p) || !Directory.Exists(p)) return "目录尚未配置或不存在";
        Actions.OpenFolder(p);
        return "已打开文件夹";
    }
}

internal static class Program
{
    private const string RevealEventName = "JingXingPanel-reveal-7B4D92A1";
    private const string DemoRevealEventName = "JingXingPanel-demo-reveal-7B4D92A1";
    private static EventWaitHandle _revealEvent;
    private static Mutex _instanceMutex;

    internal static void Lifecycle(string text)
    {
        try
        {
            var dir = Path.Combine(AppContext.BaseDirectory, MainForm.DemoMode ? "cache-demo" : "cache");
            Directory.CreateDirectory(dir);
            File.AppendAllText(Path.Combine(dir, "lifecycle.log"),
                DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + text + Environment.NewLine);
        }
        catch { }
    }

    internal static void ReleaseMutexForUpdate()
    {
        try { _instanceMutex?.ReleaseMutex(); } catch { }
        try { _instanceMutex?.Dispose(); _instanceMutex = null; } catch { }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Any(a => a == "--schedule-test"))
        {
            ConfigStore.LoadOrInitialize(persist: false);
            var raw = Probe.BuildSchedule();
            var j = JsonNode.Parse(raw) as JsonObject;
            var meta = j?["meta"] as JsonObject;
            var summary = new JsonObject
            {
                ["ok"] = true,
                ["todos"] = (j?["todos"] as JsonArray)?.Count ?? 0,
                ["activities"] = (j?["activities"] as JsonArray)?.Count ?? 0,
                ["sleeps"] = (j?["sleeps"] as JsonArray)?.Count ?? 0,
                ["hasOutfit"] = j?["outfit"] != null,
                ["hasActivityLog"] = meta?["hasActivityLog"]?.GetValue<bool>() ?? false,
                ["sleepDebtMin"] = Probe.ToLong(meta?["sleepDebtMin"]),
            };
            try { Native.AttachConsole(-1); } catch { }
            try { Console.OutputEncoding = Encoding.UTF8; } catch { }
            Console.WriteLine(summary.ToJsonString(ConfigStore.JsonOpts));
            return 0;
        }

        if (args.Any(a => a == "--schedule-crud-self-test"))
        {
            var tmpDir = Path.Combine(Path.GetTempPath(), "jx-sched-test-" + Guid.NewGuid().ToString("N")[..8]);
            Directory.CreateDirectory(tmpDir);
            try
            {
                static void Assert(bool cond, string why) { if (!cond) throw new Exception("Assertion failed: " + why); }
                var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                var futureAt = nowMs + 3_600_000L;
                var pastAt = nowMs - 3_600_000L;

                // 1. Add todo offline (skipBridge)
                var addRes = Actions.SchedAddTodo(new JsonObject { ["text"] = "喝温水提醒", ["atMs"] = futureAt, ["wakeMe"] = false }, tmpDir, skipBridge: true);
                Assert(addRes.Ok && addRes.FocusUid.StartsWith("td-T"), "add todo ok & focusUid");
                var id1 = addRes.FocusUid[3..];

                // Add past todo via direct array so we can test fired restoration semantics
                var todosPath = Path.Combine(tmpDir, "todos.json");
                var arr0 = JsonNode.Parse(File.ReadAllText(todosPath))!.AsArray();
                arr0.Add(new JsonObject { ["id"] = "Tpast1", ["text"] = "过去已完成", ["atMs"] = pastAt, ["done"] = true, ["fired"] = true, ["wakeMe"] = false });
                File.WriteAllText(todosPath, arr0.ToJsonString(ConfigStore.JsonOpts));

                // 2. Toggle done -> undone (future todo resets fired=false; past todo keeps fired=true)
                var td1 = Actions.SchedToggleTodo(new JsonObject { ["id"] = id1, ["done"] = true }, tmpDir, skipBridge: true);
                Assert(td1.Ok, "toggle done");
                var td1Undo = Actions.SchedToggleTodo(new JsonObject { ["id"] = id1, ["done"] = false }, tmpDir, skipBridge: true);
                Assert(td1Undo.Ok, "toggle undone future");
                var tpUndo = Actions.SchedToggleTodo(new JsonObject { ["id"] = "Tpast1", ["done"] = false }, tmpDir, skipBridge: true);
                Assert(tpUndo.Ok, "toggle undone past");

                // Simulate fired=true before rescheduling to further future
                var arr1 = JsonNode.Parse(File.ReadAllText(todosPath))!.AsArray();
                var fObj = arr1.OfType<JsonObject>().First(o => o["id"]?.ToString() == id1);
                Assert(!(fObj["done"]?.GetValue<bool>() ?? true) && !(fObj["fired"]?.GetValue<bool>() ?? true), "future undone resets fired=false");
                var pObj = arr1.OfType<JsonObject>().First(o => o["id"]?.ToString() == "Tpast1");
                Assert(!(pObj["done"]?.GetValue<bool>() ?? true) && (pObj["fired"]?.GetValue<bool>() ?? false), "past undone keeps fired=true");
                fObj["fired"] = true;
                File.WriteAllText(todosPath, arr1.ToJsonString(ConfigStore.JsonOpts));

                // 3. Update todo resets fired=false on future reschedule
                var upd = Actions.SchedUpdateTodo(new JsonObject { ["id"] = id1, ["text"] = "起床准备", ["atMs"] = futureAt + 1_800_000L, ["wakeMe"] = true }, tmpDir, skipBridge: true);
                Assert(upd.Ok, "update todo");
                var arr2 = JsonNode.Parse(File.ReadAllText(todosPath))!.AsArray();
                var uObj = arr2.OfType<JsonObject>().First(o => o["id"]?.ToString() == id1);
                Assert(uObj["text"]?.ToString() == "起床准备" && (uObj["wakeMe"]?.GetValue<bool>() ?? false) && !(uObj["fired"]?.GetValue<bool>() ?? true), "update fields & fired reset");

                // 4. Delete todo
                var del1 = Actions.SchedDeleteTodo(new JsonObject { ["id"] = id1 }, tmpDir);
                Assert(del1.Ok, "delete todo");
                var arr3 = JsonNode.Parse(File.ReadAllText(todosPath))!.AsArray();
                Assert(arr3.Count == 1 && arr3[0]?["id"]?.ToString() == "Tpast1", "only Tpast1 remains");

                // 5. History delete (activity-log.jsonl & sleep-log.jsonl incl stay-up)
                var actPath = Path.Combine(tmpDir, "activity-log.jsonl");
                File.WriteAllText(actPath,
                    "{\"kind\":\"activity\",\"text\":\"在逛街\",\"startedAt\":1000,\"endedAt\":2000}\n" +
                    "{\"kind\":\"task\",\"text\":\"整理图库\",\"startedAt\":3000,\"endedAt\":4000}\n" +
                    "{\"kind\":\"task\",\"text\":\"整理图库\",\"startedAt\":3000,\"endedAt\":4000}\n");
                var delAct = Actions.SchedDeleteHistory(new JsonObject
                {
                    ["source"] = "activity",
                    ["items"] = new JsonArray { new JsonObject { ["kind"] = "task", ["startedAt"] = 3000, ["endedAt"] = 4000, ["text"] = "整理图库" } }
                }, tmpDir);
                Assert(delAct.Ok, "delete single activity step");
                var actLeft = Probe.ReadLinesSafe(actPath).Where(l => !string.IsNullOrWhiteSpace(l)).ToList();
                Assert(actLeft.Count == 2, "1-for-1 duplicate removal leaves 2 lines");

                var slPath = Path.Combine(tmpDir, "sleep-log.jsonl");
                File.WriteAllText(slPath,
                    "{\"bedAt\":5000,\"wakeAt\":9000,\"text\":\"夜间睡眠\"}\n" +
                    "{\"kind\":\"stay-up\",\"from\":9500,\"to\":10500,\"reason\":\"多聊会儿\"}\n");
                var delSleep = Actions.SchedDeleteHistory(new JsonObject
                {
                    ["source"] = "sleep",
                    ["items"] = new JsonArray { new JsonObject { ["kind"] = "stay_up", ["fromMs"] = 9500, ["toMs"] = 10500 } }
                }, tmpDir);
                Assert(delSleep.Ok, "delete stay-up log");
                var slLeft = Probe.ReadLinesSafe(slPath).Where(l => !string.IsNullOrWhiteSpace(l)).ToList();
                Assert(slLeft.Count == 1 && slLeft[0].Contains("5000"), "sleep entry preserved after stay-up deletion");

                try { Native.AttachConsole(-1); } catch { }
                try { Console.OutputEncoding = Encoding.UTF8; } catch { }
                Console.WriteLine("{\"ok\":true,\"todosChecked\":4,\"historyChecked\":2}");
                return 0;
            }
            catch (Exception ex)
            {
                try { Native.AttachConsole(-1); } catch { }
                try { Console.OutputEncoding = Encoding.UTF8; } catch { }
                Console.WriteLine(JsonSerializer.Serialize(new { ok = false, error = ex.Message }));
                return 1;
            }
            finally
            {
                try { Directory.Delete(tmpDir, recursive: true); } catch { }
            }
        }

        if (args.Any(a => a == "--check-update-test"))
        {
            var res = Updater.CheckLatestAsync().GetAwaiter().GetResult();
            try { Native.AttachConsole(-1); } catch { }
            try { Console.OutputEncoding = Encoding.UTF8; } catch { }
            Console.WriteLine(JsonSerializer.Serialize(res, ConfigStore.JsonOpts));
            return res.Ok ? 0 : 1;
        }

        if (args.Any(a => a == "--sniff-test"))
        {
            var (cfg, rep) = AutoDetector.Detect(new AppConfig(), overwriteExisting: true);
            var flags = Probe.ResolveFeatureFlags(cfg, rep, Probe.Tcp(cfg.Ports.Comfyui, 200), Probe.Tcp(cfg.Ports.Tts, 200), rep.SleepFileValid);
            var summary = new JsonObject
            {
                ["bridgeFound"] = rep.Fields["bridgeDir"].Found,
                ["bridgeSource"] = rep.Fields["bridgeDir"].Source,
                ["dshFound"] = rep.Fields["dshHome"].Found,
                ["dshSource"] = rep.Fields["dshHome"].Source,
                ["dshPackCandidates"] = rep.DshPackCandidates.Count,
                ["dshDesktopFound"] = rep.Fields["dshDesktopExe"].Found,
                ["dshDesktopSource"] = rep.Fields["dshDesktopExe"].Source,
                ["snowlumaFound"] = rep.Fields["snowlumaDir"].Found,
                ["snowlumaSource"] = rep.Fields["snowlumaDir"].Source,
                ["qqFound"] = rep.Fields["qqExe"].Found,
                ["qqSource"] = rep.Fields["qqExe"].Source,
                ["nodeFound"] = rep.Fields["nodeExe"].Found,
                ["nodeSource"] = rep.Fields["nodeExe"].Source,
                ["ownerQQFound"] = rep.Fields["ownerQQ"].Found,
                ["backupScriptFound"] = rep.Fields["backupScript"].Found,
                ["ports"] = new JsonObject
                {
                    ["bridge"] = cfg.Ports.Bridge,
                    ["dsh"] = cfg.Ports.Dsh,
                    ["snowluma"] = cfg.Ports.Snowluma,
                    ["snowlumaWeb"] = cfg.Ports.SnowlumaWeb,
                    ["tts"] = cfg.Ports.Tts,
                    ["comfyui"] = cfg.Ports.Comfyui,
                },
                ["resolvedFeatures"] = flags,
            };
            try { Native.AttachConsole(-1); } catch { }
            try { Console.OutputEncoding = Encoding.UTF8; } catch { }
            Console.WriteLine(summary.ToJsonString(ConfigStore.JsonOpts));
            return 0;
        }

        var exeName = Process.GetCurrentProcess().ProcessName ?? "";
        MainForm.DemoMode = args.Any(a => a == "--demo")
            || exeName.Contains("演示")
            || exeName.Contains("测试")
            || exeName.Contains("demo", StringComparison.OrdinalIgnoreCase);

        try { Application.SetHighDpiMode(HighDpiMode.PerMonitorV2); } catch { }
        var revealName = MainForm.DemoMode ? DemoRevealEventName : RevealEventName;
        var mutexName = MainForm.DemoMode ? "JingXingPanel-demo-single-instance-7B4D92A1" : "JingXingPanel-single-instance-7B4D92A1";
        try { _revealEvent = new EventWaitHandle(false, EventResetMode.AutoReset, revealName); } catch { }
        _instanceMutex = new Mutex(true, mutexName, out var isFirst);
        if (!isFirst)
        {
            try { _revealEvent?.Set(); } catch { }
            Thread.Sleep(200);
            return 0;
        }

        ConfigStore.LoadOrInitialize(persist: !MainForm.DemoMode);
        Lifecycle("启动 pid=" + Environment.ProcessId + " demo=" + MainForm.DemoMode + " flavor=" + Updater.BuildFlavor);

        Application.ThreadException += (_, e) => Lifecycle("UI 异常: " + e.Exception);
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Lifecycle("未捕获异常: " + e.ExceptionObject);
        AppDomain.CurrentDomain.ProcessExit += (_, _) => Lifecycle("进程退出");
        ApplicationConfiguration.Initialize();
        try
        {
            var revealThread = new Thread(() =>
            {
                while (true)
                {
                    try { _revealEvent.WaitOne(); } catch { return; }
                    try { Application.OpenForms[0]?.BeginInvoke(new Action(() => (Application.OpenForms[0] as MainForm)?.ShowFromTray())); } catch { }
                }
            }) { IsBackground = true };
            revealThread.Start();
            Application.Run(new MainForm());
        }
        finally
        {
            Lifecycle("Application.Run 结束，正常退出");
        }
        return 0;
    }
}
