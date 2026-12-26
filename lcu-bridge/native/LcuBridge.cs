using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace LolHelperBridge
{
    internal class LcuCreds
    {
        public int Port;
        public string Password;
        public string Source;
    }

    internal class RawMember
    {
        public string Team;
        public string Puuid;
        public long SummonerId;
        public int ChampionId;
        public string Nickname;
        public bool IsBot;
    }

    internal class Program
    {
        private const int DefaultPort = 29999;
        private const string DefaultUrl = "https://cc.mwdec25.cn";

        private static string _lockfilePath;
        private static string _openUrl = DefaultUrl;
        private static bool _noOpen;
        private static int _port = DefaultPort;

        private static volatile bool _autoAccept;
        private static int _acceptedCount;
        private static string _lastAcceptedAt = "";
        private static readonly object _stateLock = new object();
        private static LcuCreds _cachedCreds;

        private static readonly Dictionary<string, string> PhaseLabels = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { "None", "大厅空闲" },
            { "Lobby", "组队房间" },
            { "Matchmaking", "匹配中" },
            { "CheckedIntoTournament", "冠军杯赛" },
            { "ReadyCheck", "等待接受对局" },
            { "ChampSelect", "选人阶段" },
            { "GameStart", "游戏启动中" },
            { "FailedToLaunch", "启动失败" },
            { "InProgress", "游戏加载/对局中" },
            { "Reconnect", "等待重连" },
            { "WaitingForStats", "等待战绩结算" },
            { "PreEndOfGame", "结算中" },
            { "EndOfGame", "结算界面" },
            { "TerminatedInError", "异常结束" }
        };

        private static void Main(string[] args)
        {
            try
            {
                Console.OutputEncoding = Encoding.UTF8;
            }
            catch
            {
            }

            // Allow self-signed LCU localhost certificate
            ServicePointManager.ServerCertificateValidationCallback = delegate(
                object sender,
                X509Certificate cert,
                X509Chain chain,
                SslPolicyErrors errors)
            {
                return true;
            };
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls11 | SecurityProtocolType.Tls;

            string envPort = Environment.GetEnvironmentVariable("LCU_BRIDGE_PORT");
            int parsedEnvPort;
            if (!string.IsNullOrEmpty(envPort) && int.TryParse(envPort, out parsedEnvPort) && parsedEnvPort > 0)
            {
                _port = parsedEnvPort;
            }

            string envUrl = Environment.GetEnvironmentVariable("LOL_HELPER_URL");
            if (!string.IsNullOrEmpty(envUrl))
            {
                _openUrl = envUrl.Trim();
            }

            if (args != null)
            {
                foreach (string arg in args)
                {
                    if (arg == "--no-open")
                    {
                        _noOpen = true;
                    }
                    else if (arg.StartsWith("--lockfile="))
                    {
                        _lockfilePath = arg.Substring("--lockfile=".Length).Trim('"');
                    }
                    else if (arg.StartsWith("--url="))
                    {
                        _openUrl = arg.Substring("--url=".Length).Trim('"');
                    }
                    else if (arg.StartsWith("--port="))
                    {
                        int p;
                        if (int.TryParse(arg.Substring("--port=".Length), out p) && p > 0)
                        {
                            _port = p;
                        }
                    }
                }
            }

            TcpListener listener = null;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, _port);
                listener.Start();
            }
            catch (SocketException)
            {
                // Already running — open webpage directly and exit cleanly
                Console.WriteLine("[LCU 小助手] 检测到小助手已在运行，正在为你打开网页...");
                if (!_noOpen)
                {
                    OpenBrowser(_openUrl);
                }
                return;
            }

            Console.WriteLine("====================================================");
            Console.WriteLine("  LoL 自定义战绩助手 - 本地 LCU 小助手已启动");
            Console.WriteLine("  监听地址: http://127.0.0.1:" + _port);
            Console.WriteLine("  网页地址: " + _openUrl);
            Console.WriteLine("  功能: 房间 10 人识别 / 自动接受对局（网页开关控制）");
            Console.WriteLine("  提示: 查战绩或自动接受期间请保持本窗口开启（最小化即可）");
            Console.WriteLine("  关闭本窗口即可退出");
            Console.WriteLine("====================================================");

            Thread worker = new Thread(AutoAcceptLoop);
            worker.IsBackground = true;
            worker.Start();

            if (!_noOpen)
            {
                OpenBrowser(_openUrl);
            }

            while (true)
            {
                try
                {
                    TcpClient client = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(HandleClient, client);
                }
                catch
                {
                    Thread.Sleep(50);
                }
            }
        }

        private static void OpenBrowser(string url)
        {
            try
            {
                if (string.IsNullOrEmpty(url)) return;
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = url;
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception ex)
            {
                Console.WriteLine("[提示] 无法自动打开浏览器，请手动访问：" + url + " (" + ex.Message + ")");
            }
        }

        private static void AutoAcceptLoop()
        {
            JavaScriptSerializer ser = new JavaScriptSerializer();
            while (true)
            {
                try
                {
                    if (!_autoAccept)
                    {
                        Thread.Sleep(500);
                        continue;
                    }

                    LcuCreds creds = _cachedCreds;
                    if (creds == null)
                    {
                        creds = DiscoverLcuCredentials();
                        _cachedCreds = creds;
                    }

                    if (creds == null)
                    {
                        Thread.Sleep(1500);
                        continue;
                    }

                    string rawPhase;
                    try
                    {
                        rawPhase = LcuRequest(creds, "/lol-gameflow/v1/gameflow-phase", 2000);
                    }
                    catch
                    {
                        _cachedCreds = null;
                        Thread.Sleep(1500);
                        continue;
                    }

                    string phase = (rawPhase ?? "None").Trim().Trim('"');
                    if (string.Equals(phase, "ReadyCheck", StringComparison.OrdinalIgnoreCase))
                    {
                        bool shouldAccept = true;
                        Dictionary<string, object> rc = LcuRequestJson(creds, "/lol-matchmaking/v1/ready-check", ser) as Dictionary<string, object>;
                        if (rc != null)
                        {
                            string resp = GetStr(rc, "playerResponse");
                            if (string.Equals(resp, "Accepted", StringComparison.OrdinalIgnoreCase) ||
                                string.Equals(resp, "Declined", StringComparison.OrdinalIgnoreCase))
                            {
                                shouldAccept = false;
                            }
                        }

                        if (shouldAccept && _autoAccept)
                        {
                            try
                            {
                                LcuPost(creds, "/lol-matchmaking/v1/ready-check/accept", 3000);
                                string nowText;
                                int count;
                                lock (_stateLock)
                                {
                                    _acceptedCount += 1;
                                    count = _acceptedCount;
                                    nowText = DateTime.Now.ToString("HH:mm:ss");
                                    _lastAcceptedAt = nowText;
                                }
                                Console.WriteLine("[自动接受] " + nowText + " 已自动接受对局（本次运行第 " + count + " 次）");
                                Thread.Sleep(1500);
                                continue;
                            }
                            catch
                            {
                                // ReadyCheck may have already ended or been accepted
                            }
                        }
                    }

                    Thread.Sleep(800);
                }
                catch
                {
                    Thread.Sleep(1000);
                }
            }
        }

        private static Dictionary<string, object> BuildAutoAcceptPayload()
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            lock (_stateLock)
            {
                payload["ok"] = true;
                payload["autoAcceptSupported"] = true;
                payload["autoAccept"] = _autoAccept;
                payload["acceptedCount"] = _acceptedCount;
                payload["lastAcceptedAt"] = _lastAcceptedAt ?? "";
            }
            return payload;
        }

        private static void HandleClient(object state)
        {
            TcpClient client = (TcpClient)state;
            try
            {
                client.ReceiveTimeout = 5000;
                client.SendTimeout = 10000;
                using (NetworkStream stream = client.GetStream())
                {
                    string requestLine = ReadLineAscii(stream);
                    if (string.IsNullOrEmpty(requestLine)) return;

                    int contentLength = 0;
                    while (true)
                    {
                        string header = ReadLineAscii(stream);
                        if (string.IsNullOrEmpty(header)) break;
                        int colonIdx = header.IndexOf(':');
                        if (colonIdx > 0)
                        {
                            string hName = header.Substring(0, colonIdx).Trim();
                            if (string.Equals(hName, "Content-Length", StringComparison.OrdinalIgnoreCase))
                            {
                                int len;
                                if (int.TryParse(header.Substring(colonIdx + 1).Trim(), out len) && len > 0 && len <= 65536)
                                {
                                    contentLength = len;
                                }
                            }
                        }
                    }

                    string body = "";
                    if (contentLength > 0)
                    {
                        body = ReadExactUtf8(stream, contentLength);
                    }

                    string[] parts = requestLine.Split(' ');
                    if (parts.Length < 2)
                    {
                        WriteResponse(stream, 400, "Bad Request", "{\"ok\":false,\"message\":\"Bad request\"}");
                        return;
                    }

                    string method = parts[0].ToUpperInvariant();
                    string rawPath = parts[1];
                    int qIdx = rawPath.IndexOf('?');
                    string path = qIdx >= 0 ? rawPath.Substring(0, qIdx) : rawPath;
                    string query = qIdx >= 0 ? rawPath.Substring(qIdx + 1) : "";

                    if (method == "OPTIONS")
                    {
                        WriteOptionsResponse(stream);
                        return;
                    }

                    JavaScriptSerializer ser = new JavaScriptSerializer();

                    if (method == "GET" && path == "/health")
                    {
                        LcuCreds creds = DiscoverLcuCredentials();
                        bool connected = false;
                        if (creds != null)
                        {
                            try
                            {
                                LcuRequest(creds, "/lol-gameflow/v1/gameflow-phase", 2000);
                                connected = true;
                                _cachedCreds = creds;
                            }
                            catch
                            {
                                connected = false;
                                _cachedCreds = null;
                            }
                        }
                        else
                        {
                            _cachedCreds = null;
                        }

                        Dictionary<string, object> payload = BuildAutoAcceptPayload();
                        payload["service"] = "lcu-bridge-native";
                        payload["version"] = "2.1.0";
                        payload["lcuConnected"] = connected;
                        WriteResponse(stream, 200, "OK", ser.Serialize(payload));
                        return;
                    }

                    if (path == "/auto-accept")
                    {
                        if (method == "GET")
                        {
                            if (!string.IsNullOrEmpty(query))
                            {
                                string enabledParam = GetQueryParam(query, "enabled");
                                if (enabledParam == "1" || string.Equals(enabledParam, "true", StringComparison.OrdinalIgnoreCase))
                                {
                                    SetAutoAccept(true);
                                }
                                else if (enabledParam == "0" || string.Equals(enabledParam, "false", StringComparison.OrdinalIgnoreCase))
                                {
                                    SetAutoAccept(false);
                                }
                            }
                            WriteResponse(stream, 200, "OK", ser.Serialize(BuildAutoAcceptPayload()));
                            return;
                        }

                        if (method == "POST")
                        {
                            bool nextEnabled = _autoAccept;
                            if (!string.IsNullOrEmpty(body))
                            {
                                try
                                {
                                    Dictionary<string, object> reqBody = ser.DeserializeObject(body) as Dictionary<string, object>;
                                    if (reqBody != null && reqBody.ContainsKey("enabled"))
                                    {
                                        nextEnabled = GetBool(reqBody, "enabled");
                                    }
                                }
                                catch
                                {
                                }
                            }
                            SetAutoAccept(nextEnabled);
                            WriteResponse(stream, 200, "OK", ser.Serialize(BuildAutoAcceptPayload()));
                            return;
                        }
                    }

                    if (method == "GET" && path == "/room")
                    {
                        LcuCreds creds = DiscoverLcuCredentials();
                        if (creds == null)
                        {
                            Dictionary<string, object> err = new Dictionary<string, object>();
                            err["ok"] = false;
                            err["connected"] = false;
                            err["errorCode"] = "CLIENT_NOT_FOUND";
                            err["message"] = "未检测到运行中的英雄联盟客户端，请先启动 LoL 客户端";
                            WriteResponse(stream, 200, "OK", ser.Serialize(err));
                            return;
                        }

                        try
                        {
                            Dictionary<string, object> room = ExtractRoomPlayers(creds, ser);
                            WriteResponse(stream, 200, "OK", ser.Serialize(room));
                        }
                        catch (Exception ex)
                        {
                            Dictionary<string, object> err = new Dictionary<string, object>();
                            err["ok"] = false;
                            err["connected"] = false;
                            err["errorCode"] = "LCU_REQUEST_FAILED";
                            err["message"] = "读取 LoL 客户端数据失败（请确认客户端已完全登录）：" + ex.Message;
                            WriteResponse(stream, 200, "OK", ser.Serialize(err));
                        }
                        return;
                    }

                    WriteResponse(stream, 404, "Not Found", "{\"ok\":false,\"message\":\"Not found\"}");
                }
            }
            catch
            {
            }
            finally
            {
                try
                {
                    client.Close();
                }
                catch
                {
                }
            }
        }

        private static string ReadLineAscii(NetworkStream stream)
        {
            List<byte> bytes = new List<byte>();
            while (bytes.Count < 8192)
            {
                int b = stream.ReadByte();
                if (b == -1) break;
                if (b == '\n') break;
                if (b != '\r') bytes.Add((byte)b);
            }
            return Encoding.ASCII.GetString(bytes.ToArray());
        }

        private static void SetAutoAccept(bool enabled)
        {
            bool changed = (_autoAccept != enabled);
            _autoAccept = enabled;
            if (changed)
            {
                Console.WriteLine("[自动接受] " + DateTime.Now.ToString("HH:mm:ss") + (enabled ? " 已开启（找到对局后立即自动接受）" : " 已关闭"));
            }
        }

        private static string ReadExactUtf8(NetworkStream stream, int length)
        {
            byte[] buf = new byte[length];
            int total = 0;
            while (total < length)
            {
                int read = stream.Read(buf, total, length - total);
                if (read <= 0) break;
                total += read;
            }
            return Encoding.UTF8.GetString(buf, 0, total);
        }

        private static string GetQueryParam(string query, string key)
        {
            string[] pairs = query.Split('&');
            foreach (string pair in pairs)
            {
                int eq = pair.IndexOf('=');
                if (eq <= 0) continue;
                string k = Uri.UnescapeDataString(pair.Substring(0, eq));
                if (string.Equals(k, key, StringComparison.OrdinalIgnoreCase))
                {
                    return Uri.UnescapeDataString(pair.Substring(eq + 1));
                }
            }
            return "";
        }

        private static void WriteOptionsResponse(NetworkStream stream)
        {
            StringBuilder sb = new StringBuilder();
            sb.Append("HTTP/1.1 204 No Content\r\n");
            sb.Append("Access-Control-Allow-Origin: *\r\n");
            sb.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n");
            sb.Append("Access-Control-Allow-Headers: Content-Type\r\n");
            sb.Append("Access-Control-Allow-Private-Network: true\r\n");
            sb.Append("Cache-Control: no-store\r\n");
            sb.Append("Connection: close\r\n\r\n");
            byte[] data = Encoding.ASCII.GetBytes(sb.ToString());
            stream.Write(data, 0, data.Length);
        }

        private static void WriteResponse(NetworkStream stream, int statusCode, string reason, string jsonBody)
        {
            byte[] bodyBytes = Encoding.UTF8.GetBytes(jsonBody);
            StringBuilder sb = new StringBuilder();
            sb.Append("HTTP/1.1 ").Append(statusCode).Append(' ').Append(reason).Append("\r\n");
            sb.Append("Content-Type: application/json; charset=utf-8\r\n");
            sb.Append("Content-Length: ").Append(bodyBytes.Length).Append("\r\n");
            sb.Append("Access-Control-Allow-Origin: *\r\n");
            sb.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n");
            sb.Append("Access-Control-Allow-Headers: Content-Type\r\n");
            sb.Append("Access-Control-Allow-Private-Network: true\r\n");
            sb.Append("Cache-Control: no-store\r\n");
            sb.Append("Connection: close\r\n\r\n");
            byte[] headerBytes = Encoding.ASCII.GetBytes(sb.ToString());
            stream.Write(headerBytes, 0, headerBytes.Length);
            stream.Write(bodyBytes, 0, bodyBytes.Length);
        }

        private static LcuCreds DiscoverLcuCredentials()
        {
            // 1. Explicit lockfile
            string explicitPath = !string.IsNullOrEmpty(_lockfilePath)
                ? _lockfilePath
                : Environment.GetEnvironmentVariable("LCU_LOCKFILE_PATH");
            if (!string.IsNullOrEmpty(explicitPath))
            {
                LcuCreds c = ReadLockfileAt(explicitPath);
                if (c != null) return c;
            }

            // 2. WMI running LeagueClient / LeagueClientUx
            List<int> runningPids = new List<int>();
            try
            {
                using (ManagementObjectSearcher searcher = new ManagementObjectSearcher(
                    "SELECT Name, ProcessId, CommandLine, ExecutablePath FROM Win32_Process WHERE Name='LeagueClient.exe' OR Name='LeagueClientUx.exe'"))
                {
                    foreach (ManagementObject obj in searcher.Get())
                    {
                        try
                        {
                            object pidObj = obj["ProcessId"];
                            if (pidObj != null)
                            {
                                runningPids.Add(Convert.ToInt32(pidObj));
                            }

                            string cmdLine = obj["CommandLine"] as string;
                            if (!string.IsNullOrEmpty(cmdLine))
                            {
                                LcuCreds parsed = ParseProcessCommandLine(cmdLine, "process");
                                if (parsed != null) return parsed;
                            }

                            string exePath = obj["ExecutablePath"] as string;
                            if (!string.IsNullOrEmpty(exePath))
                            {
                                string dir = Path.GetDirectoryName(exePath);
                                if (!string.IsNullOrEmpty(dir))
                                {
                                    LcuCreds direct = ReadLockfileAt(Path.Combine(dir, "lockfile"));
                                    if (direct != null) return direct;
                                    LcuCreds parent = ReadLockfileAt(Path.Combine(dir, "..", "lockfile"));
                                    if (parent != null) return parent;
                                }
                            }
                        }
                        catch
                        {
                        }
                    }
                }
            }
            catch
            {
            }

            // 3. Gather install dirs from registry + common paths
            List<string> installDirs = new List<string>();
            HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (string dir in DiscoverInstallDirsFromRegistry())
            {
                if (!string.IsNullOrEmpty(dir) && seen.Add(dir))
                {
                    installDirs.Add(dir);
                }
            }
            foreach (string dir in GetCommonInstallDirs())
            {
                if (seen.Add(dir))
                {
                    installDirs.Add(dir);
                }
            }

            foreach (string dir in installDirs)
            {
                LcuCreds c1 = ReadLockfileAt(Path.Combine(dir, "LeagueClient", "lockfile"));
                if (c1 != null) return c1;
                LcuCreds c2 = ReadLockfileAt(Path.Combine(dir, "lockfile"));
                if (c2 != null) return c2;
            }

            // 4. Fallback to active LeagueClientUx.log when a client process is running
            if (runningPids.Count > 0)
            {
                LcuCreds logCreds = DiscoverViaUxLogs(installDirs, runningPids);
                if (logCreds != null) return logCreds;
            }

            return null;
        }

        private static LcuCreds ReadLockfileAt(string path)
        {
            try
            {
                if (string.IsNullOrEmpty(path) || !File.Exists(path)) return null;
                string content;
                using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                using (StreamReader sr = new StreamReader(fs, Encoding.UTF8))
                {
                    content = sr.ReadToEnd();
                }
                if (string.IsNullOrEmpty(content)) return null;
                string firstLine = content.Trim().Split('\n')[0].Trim();
                string[] parts = firstLine.Split(':');
                if (parts.Length < 5) return null;
                int port;
                if (!int.TryParse(parts[2], out port) || port <= 0 || string.IsNullOrEmpty(parts[3])) return null;
                LcuCreds creds = new LcuCreds();
                creds.Port = port;
                creds.Password = parts[3];
                creds.Source = "lockfile";
                return creds;
            }
            catch
            {
                return null;
            }
        }

        private static LcuCreds ParseProcessCommandLine(string text, string source)
        {
            if (string.IsNullOrEmpty(text)) return null;
            Match pm = Regex.Match(text, @"--app-port=(\d+)");
            Match tm = Regex.Match(text, @"--remoting-auth-token=([\w-]+)");
            if (!pm.Success || !tm.Success) return null;
            int port;
            if (!int.TryParse(pm.Groups[1].Value, out port) || port <= 0) return null;
            LcuCreds creds = new LcuCreds();
            creds.Port = port;
            creds.Password = tm.Groups[1].Value;
            creds.Source = source;
            return creds;
        }

        private static LcuCreds ParseUxLogContent(string content)
        {
            if (string.IsNullOrEmpty(content)) return null;
            Match um = Regex.Match(content, @"https://riot:([^@\s""'<>]+)@127\.0\.0\.1:(\d+)");
            if (um.Success)
            {
                int port;
                if (int.TryParse(um.Groups[2].Value, out port) && port > 0 && !string.IsNullOrEmpty(um.Groups[1].Value))
                {
                    LcuCreds creds = new LcuCreds();
                    creds.Port = port;
                    creds.Password = um.Groups[1].Value;
                    creds.Source = "ux-log";
                    return creds;
                }
            }
            return ParseProcessCommandLine(content, "ux-log");
        }

        private static List<string> DiscoverInstallDirsFromRegistry()
        {
            List<string> dirs = new List<string>();
            TryAddRegistryValue(dirs, Registry.CurrentUser, @"Software\Tencent\LOL", "InstallPath");
            TryAddRegistryValue(dirs, Registry.LocalMachine, @"SOFTWARE\Tencent\LOL", "InstallPath");
            TryAddRegistryValue(dirs, Registry.LocalMachine, @"SOFTWARE\WOW6432Node\Tencent\LOL", "InstallPath");
            TryAddRegistryValue(dirs, Registry.LocalMachine, @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\英雄联盟", "InstallLocation");
            TryAddRegistryValue(dirs, Registry.LocalMachine, @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\英雄联盟", "UninstallString");
            TryAddRegistryValue(dirs, Registry.LocalMachine, @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\英雄联盟", "InstallLocation");
            TryAddRegistryValue(dirs, Registry.LocalMachine, @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\英雄联盟", "UninstallString");
            return dirs;
        }

        private static void TryAddRegistryValue(List<string> dirs, RegistryKey root, string subKey, string valueName)
        {
            try
            {
                using (RegistryKey key = root.OpenSubKey(subKey))
                {
                    if (key == null) return;
                    string raw = key.GetValue(valueName) as string;
                    if (string.IsNullOrEmpty(raw)) return;
                    string cleaned = raw.Trim().Trim('"');
                    if (cleaned.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                    {
                        cleaned = Path.GetDirectoryName(cleaned);
                    }
                    if (!string.IsNullOrEmpty(cleaned))
                    {
                        dirs.Add(cleaned);
                    }
                }
            }
            catch
            {
            }
        }

        private static List<string> GetCommonInstallDirs()
        {
            string[] drives = new string[] { "C:\\", "D:\\", "E:\\", "F:\\", "G:\\" };
            string[] relDirs = new string[]
            {
                @"WeGameApps\英雄联盟",
                @"WeGameApps\英雄联盟(1)",
                @"Program Files (x86)\WeGameApps\英雄联盟",
                @"Program Files\WeGameApps\英雄联盟",
                @"WeGameApps\rail_apps\League of Legends",
                @"Program Files\腾讯游戏\英雄联盟",
                @"Program Files (x86)\腾讯游戏\英雄联盟",
                @"腾讯游戏\英雄联盟",
                @"英雄联盟",
                @"Riot Games\League of Legends",
                @"Games\League of Legends"
            };
            List<string> dirs = new List<string>();
            foreach (string d in drives)
            {
                foreach (string r in relDirs)
                {
                    dirs.Add(Path.Combine(d, r));
                }
            }
            return dirs;
        }

        private class LogCandidate
        {
            public string FullPath;
            public DateTime LastWriteUtc;
            public bool MatchesPid;
        }

        private static LcuCreds DiscoverViaUxLogs(List<string> installDirs, List<int> runningPids)
        {
            List<LogCandidate> candidates = new List<LogCandidate>();
            foreach (string dir in installDirs)
            {
                string[] searchDirs = new string[]
                {
                    Path.Combine(dir, "LeagueClient"),
                    Path.Combine(dir, "Game", "Logs", "LeagueClient Logs")
                };
                foreach (string sDir in searchDirs)
                {
                    try
                    {
                        if (!Directory.Exists(sDir)) continue;
                        string[] files = Directory.GetFiles(sDir, "*_LeagueClientUx.log");
                        foreach (string file in files)
                        {
                            string name = Path.GetFileName(file);
                            bool match = false;
                            foreach (int pid in runningPids)
                            {
                                if (name.IndexOf("_" + pid + "_", StringComparison.Ordinal) >= 0)
                                {
                                    match = true;
                                    break;
                                }
                            }
                            DateTime mtime = DateTime.MinValue;
                            try
                            {
                                mtime = File.GetLastWriteTimeUtc(file);
                            }
                            catch
                            {
                            }
                            LogCandidate lc = new LogCandidate();
                            lc.FullPath = file;
                            lc.LastWriteUtc = mtime;
                            lc.MatchesPid = match;
                            candidates.Add(lc);
                        }
                    }
                    catch
                    {
                    }
                }
            }

            candidates.Sort(delegate(LogCandidate a, LogCandidate b)
            {
                if (a.MatchesPid != b.MatchesPid) return a.MatchesPid ? -1 : 1;
                return b.LastWriteUtc.CompareTo(a.LastWriteUtc);
            });

            int limit = Math.Min(6, candidates.Count);
            for (int i = 0; i < limit; i++)
            {
                string head = ReadFileHead(candidates[i].FullPath, 65536);
                LcuCreds parsed = ParseUxLogContent(head);
                if (parsed != null) return parsed;
            }
            return null;
        }

        private static string ReadFileHead(string path, int maxBytes)
        {
            try
            {
                using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    byte[] buf = new byte[maxBytes];
                    int read = fs.Read(buf, 0, maxBytes);
                    if (read <= 0) return "";
                    return Encoding.UTF8.GetString(buf, 0, read);
                }
            }
            catch
            {
                return "";
            }
        }

        private static string LcuPost(LcuCreds creds, string endpoint, int timeoutMs)
        {
            string url = "https://127.0.0.1:" + creds.Port + endpoint;
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "POST";
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            req.ContentLength = 0;
            req.Accept = "application/json";
            req.Proxy = null;
            string auth = Convert.ToBase64String(Encoding.ASCII.GetBytes("riot:" + creds.Password));
            req.Headers["Authorization"] = "Basic " + auth;

            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            using (Stream s = resp.GetResponseStream())
            using (StreamReader sr = new StreamReader(s, Encoding.UTF8))
            {
                return sr.ReadToEnd();
            }
        }

        private static string LcuRequest(LcuCreds creds, string endpoint, int timeoutMs)
        {
            string url = "https://127.0.0.1:" + creds.Port + endpoint;
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            req.Accept = "application/json";
            req.Proxy = null;
            string auth = Convert.ToBase64String(Encoding.ASCII.GetBytes("riot:" + creds.Password));
            req.Headers["Authorization"] = "Basic " + auth;

            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            using (Stream s = resp.GetResponseStream())
            using (StreamReader sr = new StreamReader(s, Encoding.UTF8))
            {
                return sr.ReadToEnd();
            }
        }

        private static object LcuRequestJson(LcuCreds creds, string endpoint, JavaScriptSerializer ser)
        {
            try
            {
                string raw = LcuRequest(creds, endpoint, 4000);
                if (string.IsNullOrEmpty(raw)) return null;
                return ser.DeserializeObject(raw);
            }
            catch
            {
                return null;
            }
        }

        private static Dictionary<string, object> ExtractRoomPlayers(LcuCreds creds, JavaScriptSerializer ser)
        {
            string rawPhase = LcuRequest(creds, "/lol-gameflow/v1/gameflow-phase", 4000);
            string phase = (rawPhase ?? "None").Trim().Trim('"');
            if (string.IsNullOrEmpty(phase)) phase = "None";

            string phaseLabel = PhaseLabels.ContainsKey(phase) ? PhaseLabels[phase] : phase;

            Dictionary<string, object> currentSummoner = LcuRequestJson(creds, "/lol-summoner/v1/current-summoner", ser) as Dictionary<string, object>;
            string selfPuuid = GetStr(currentSummoner, "puuid");
            long selfSummonerId = GetLong(currentSummoner, "summonerId");
            string selfName = FormatRiotId(currentSummoner);

            List<RawMember> blueRaw = new List<RawMember>();
            List<RawMember> redRaw = new List<RawMember>();
            string note = "";

            if (phase == "InProgress" || phase == "GameStart" || phase == "Reconnect" ||
                phase == "WaitingForStats" || phase == "PreEndOfGame" || phase == "EndOfGame")
            {
                Dictionary<string, object> session = LcuRequestJson(creds, "/lol-gameflow/v1/session", ser) as Dictionary<string, object>;
                Dictionary<string, object> gameData = GetDict(session, "gameData");
                AddMembersFromArray(blueRaw, GetArray(gameData, "teamOne"), "blue");
                AddMembersFromArray(redRaw, GetArray(gameData, "teamTwo"), "red");
            }
            else if (phase == "ChampSelect")
            {
                Dictionary<string, object> cs = LcuRequestJson(creds, "/lol-champ-select/v1/session", ser) as Dictionary<string, object>;
                AddMembersFromArray(blueRaw, GetArray(cs, "myTeam"), "blue");
                AddMembersFromArray(redRaw, GetArray(cs, "theirTeam"), "red");
                if (redRaw.Count == 0)
                {
                    note = "选人阶段通常只能读取己方队员，进入加载或对局中可读取双方 10 人";
                }
            }
            else if (phase == "Lobby" || phase == "Matchmaking" || phase == "ReadyCheck")
            {
                Dictionary<string, object> lobby = LcuRequestJson(creds, "/lol-lobby/v2/lobby", ser) as Dictionary<string, object>;
                Dictionary<string, object> gameConfig = GetDict(lobby, "gameConfig");
                bool isCustom = GetBool(gameConfig, "isCustom");
                if (isCustom)
                {
                    if (phase == "Lobby") phaseLabel = "自定义房间";
                    AddMembersFromArray(blueRaw, GetArray(gameConfig, "customTeam100"), "blue");
                    AddMembersFromArray(redRaw, GetArray(gameConfig, "customTeam200"), "red");
                }
                else
                {
                    AddMembersFromArray(blueRaw, GetArray(lobby, "members"), "blue");
                }
            }

            Dictionary<string, string> summonerCache = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            List<Dictionary<string, object>> blueTeam = HydrateTeam(creds, ser, blueRaw, selfPuuid, selfSummonerId, selfName, summonerCache);
            List<Dictionary<string, object>> redTeam = HydrateTeam(creds, ser, redRaw, selfPuuid, selfSummonerId, selfName, summonerCache);

            int total = blueTeam.Count + redTeam.Count;
            if (string.IsNullOrEmpty(note) && total == 0)
            {
                note = "当前未处于房间或对局中，请进入房间、选人或对局后重试";
            }

            Dictionary<string, object> result = new Dictionary<string, object>();
            result["ok"] = true;
            result["connected"] = true;
            result["phase"] = phase;
            result["phaseLabel"] = phaseLabel;
            result["blueTeam"] = blueTeam;
            result["redTeam"] = redTeam;
            result["totalPlayers"] = total;
            result["note"] = note;
            result["selfName"] = selfName ?? "";
            return result;
        }

        private static List<Dictionary<string, object>> HydrateTeam(
            LcuCreds creds,
            JavaScriptSerializer ser,
            List<RawMember> members,
            string selfPuuid,
            long selfSummonerId,
            string selfName,
            Dictionary<string, string> cache)
        {
            List<Dictionary<string, object>> list = new List<Dictionary<string, object>>();
            foreach (RawMember m in members)
            {
                if (m.IsBot) continue;
                string nickname = ResolveNickname(creds, ser, m, cache);
                if (string.IsNullOrEmpty(nickname)) continue;

                bool isSelf =
                    (!string.IsNullOrEmpty(selfPuuid) && !string.IsNullOrEmpty(m.Puuid) && string.Equals(selfPuuid, m.Puuid, StringComparison.OrdinalIgnoreCase)) ||
                    (selfSummonerId > 0 && m.SummonerId == selfSummonerId) ||
                    (!string.IsNullOrEmpty(selfName) && string.Equals(selfName, nickname, StringComparison.Ordinal));

                Dictionary<string, object> item = new Dictionary<string, object>();
                item["nickname"] = nickname;
                item["championId"] = m.ChampionId;
                item["isSelf"] = isSelf;
                item["isBot"] = false;
                list.Add(item);
            }
            return list;
        }

        private static string ResolveNickname(LcuCreds creds, JavaScriptSerializer ser, RawMember m, Dictionary<string, string> cache)
        {
            if (!string.IsNullOrEmpty(m.Nickname) && m.Nickname.Contains("#"))
            {
                return m.Nickname;
            }
            string key = !string.IsNullOrEmpty(m.Puuid)
                ? "puuid:" + m.Puuid
                : (m.SummonerId > 0 ? "id:" + m.SummonerId : "");
            if (string.IsNullOrEmpty(key)) return m.Nickname ?? "";
            if (cache.ContainsKey(key)) return cache[key];

            string resolved = "";
            if (!string.IsNullOrEmpty(m.Puuid))
            {
                Dictionary<string, object> info = LcuRequestJson(creds, "/lol-summoner/v2/summoners/puuid/" + Uri.EscapeDataString(m.Puuid), ser) as Dictionary<string, object>;
                resolved = FormatRiotId(info);
            }
            if (string.IsNullOrEmpty(resolved) && m.SummonerId > 0)
            {
                Dictionary<string, object> info2 = LcuRequestJson(creds, "/lol-summoner/v1/summoners/" + m.SummonerId, ser) as Dictionary<string, object>;
                resolved = FormatRiotId(info2);
            }
            if (string.IsNullOrEmpty(resolved))
            {
                resolved = m.Nickname ?? "";
            }
            cache[key] = resolved;
            return resolved;
        }

        private static void AddMembersFromArray(List<RawMember> target, ArrayList arr, string team)
        {
            if (arr == null) return;
            foreach (object obj in arr)
            {
                Dictionary<string, object> d = obj as Dictionary<string, object>;
                if (d == null) continue;
                bool isBot = IsBotMember(d);
                string puuid = GetStr(d, "puuid");
                long summonerId = GetLong(d, "summonerId");
                string nick = FormatRiotId(d);
                bool hasPuuid = !string.IsNullOrEmpty(puuid) && !Regex.IsMatch(puuid.Replace("-", ""), @"^0+$");
                bool isEmpty = !isBot && !hasPuuid && summonerId <= 0 && string.IsNullOrEmpty(nick);
                if (isEmpty) continue;

                RawMember rm = new RawMember();
                rm.Team = team;
                rm.Puuid = puuid;
                rm.SummonerId = summonerId;
                rm.ChampionId = (int)GetLong(d, "championId");
                rm.Nickname = nick;
                rm.IsBot = isBot;
                target.Add(rm);
            }
        }

        private static bool IsBotMember(Dictionary<string, object> d)
        {
            if (GetBool(d, "isBot")) return true;
            if (string.Equals(GetStr(d, "playerType"), "BOT", StringComparison.OrdinalIgnoreCase)) return true;
            string diff = GetStr(d, "botDifficulty");
            if (!string.IsNullOrEmpty(diff) && !string.Equals(diff, "NONE", StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        private static string FormatRiotId(Dictionary<string, object> d)
        {
            if (d == null) return "";
            string riotId = GetStr(d, "riotId");
            if (!string.IsNullOrEmpty(riotId) && riotId.Contains("#")) return riotId;
            string gameName = GetStr(d, "gameName");
            if (string.IsNullOrEmpty(gameName)) gameName = GetStr(d, "riotIdGameName");
            string tagLine = GetStr(d, "tagLine");
            if (string.IsNullOrEmpty(tagLine)) tagLine = GetStr(d, "riotIdTagline");
            if (!string.IsNullOrEmpty(gameName) && !string.IsNullOrEmpty(tagLine)) return gameName + "#" + tagLine;
            if (!string.IsNullOrEmpty(gameName)) return gameName;
            string disp = GetStr(d, "displayName");
            if (!string.IsNullOrEmpty(disp)) return disp;
            return GetStr(d, "summonerName");
        }

        private static Dictionary<string, object> GetDict(Dictionary<string, object> d, string key)
        {
            if (d == null || !d.ContainsKey(key)) return null;
            return d[key] as Dictionary<string, object>;
        }

        private static ArrayList GetArray(Dictionary<string, object> d, string key)
        {
            if (d == null || !d.ContainsKey(key)) return null;
            object v = d[key];
            if (v is ArrayList) return (ArrayList)v;
            if (v is object[]) return new ArrayList((object[])v);
            return null;
        }

        private static string GetStr(Dictionary<string, object> d, string key)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return "";
            return Convert.ToString(d[key]).Trim();
        }

        private static long GetLong(Dictionary<string, object> d, string key)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return 0;
            long val;
            if (long.TryParse(Convert.ToString(d[key]), out val)) return val;
            return 0;
        }

        private static bool GetBool(Dictionary<string, object> d, string key)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return false;
            bool val;
            if (bool.TryParse(Convert.ToString(d[key]), out val)) return val;
            return false;
        }
    }
}
