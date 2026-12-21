// Built with the Windows .NET Framework compiler. The running app cannot
// replace its own executable, so this helper runs from the private download
// directory. No shell, network access, service or administrator privileges.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

static class UpdateWindows
{
    const string Marker = "resources/DocamoleUpdate.sha256";
    const string App = "Docamole.exe";

    static void Require(bool ok)
    {
        if (!ok) throw new InvalidDataException();
    }

    static string Digest(Stream stream)
    {
        using (var hash = SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    static void CheckDirectory(string dir)
    {
        for (var item = new DirectoryInfo(dir); item != null; item = item.Parent)
            Require(item.Exists && (item.Attributes & FileAttributes.ReparsePoint) == 0);
    }

    // Hash contents and relative paths, including empty folders. Any change
    // (even an extra document) makes replacement of this directory unsafe.
    static void Inventory(string root, string dir, List<string> entries)
    {
        foreach (var item in new DirectoryInfo(dir).EnumerateFileSystemInfos())
        {
            Require((item.Attributes & FileAttributes.ReparsePoint) == 0);
            string key = item.FullName.Substring(root.Length + 1).Replace('\\', '/');
            if (key == Marker) continue;
            if (item is DirectoryInfo)
            {
                entries.Add(key + "/");
                Inventory(root, item.FullName, entries);
            }
            else using (var file = File.OpenRead(item.FullName))
                entries.Add(Digest(file) + " " + key);
        }
    }

    static string Fingerprint(string root)
    {
        CheckDirectory(root);
        var entries = new List<string>();
        Inventory(root, root, entries);
        entries.Sort(StringComparer.Ordinal);
        using (var bytes = new MemoryStream(Encoding.UTF8.GetBytes(string.Join("\n", entries))))
            return Digest(bytes);
    }

    static string Verify(string root)
    {
        var actual = Fingerprint(root);
        Require(File.ReadAllText(Path.Combine(root, Marker)) == actual);
        return actual;
    }

    static void Extract(string archive, string sha256, string next)
    {
        Require(!Directory.Exists(next));
        Directory.CreateDirectory(next);
        using (var input = File.OpenRead(archive))
        {
            Require(Digest(input) == sha256);
            input.Position = 0;
            using (var zip = new ZipArchive(input, ZipArchiveMode.Read))
            {
                Require(zip.Entries.Count <= 50000);
                long remaining = 1536L * 1024 * 1024;
                var attributes = typeof(ZipArchiveEntry).GetProperty("ExternalAttributes");
                var buffer = new byte[81920];
                foreach (var entry in zip.Entries)
                {
                    var name = entry.FullName.Replace('\\', '/');
                    if (attributes != null)
                    {
                        int flags = (int)attributes.GetValue(entry, null);
                        Require((flags & (int)FileAttributes.ReparsePoint) == 0 &&
                            ((flags >> 16) & 0xF000) != 0xA000);
                    }
                    bool folder = name.EndsWith("/");
                    if (folder) name = name.Substring(0, name.Length - 1);
                    foreach (var part in name.Split('/'))
                        Require(part.Length > 0 && !part.EndsWith(".") && !part.EndsWith(" ") &&
                            part.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 &&
                            !Regex.IsMatch(part, @"^(CON|PRN|AUX|NUL|COM\d|LPT\d)(\.|$)", RegexOptions.IgnoreCase));
                    // Only construct fresh regular files/directories. Never
                    // materialize archive metadata as links or permissions.
                    var path = Path.GetFullPath(Path.Combine(next, name));
                    Require(path.StartsWith(next + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase));
                    if (folder) { Directory.CreateDirectory(path); continue; }
                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    Require(entry.Length <= remaining);
                    using (var source = entry.Open())
                    using (var dest = new FileStream(path, FileMode.CreateNew, FileAccess.Write))
                    {
                        int count;
                        while ((count = source.Read(buffer, 0, buffer.Length)) > 0)
                        {
                            remaining -= count;
                            Require(remaining >= 0);
                            dest.Write(buffer, 0, count);
                        }
                        Require(dest.Length == entry.Length);
                    }
                }
            }
        }
    }

    static void Move(string from, string to)
    {
        // Chromium subprocesses and file scanners may release locks slightly later.
        for (int attempt = 0; ; attempt++)
        {
            try { Directory.Move(from, to); return; }
            catch (IOException) { if (attempt >= 24) throw; }
            catch (UnauthorizedAccessException) { if (attempt >= 24) throw; }
            Thread.Sleep(200);
        }
    }

    static void Launch(string root)
    {
        using (Process.Start(new ProcessStartInfo(Path.Combine(root, App)) {
            UseShellExecute = false, WorkingDirectory = root
        })) { }
    }

    // Every packaged MCP process holds this file open for reading. A normal
    // Chromium subprocess does not. Check before asking the UI to quit and
    // again immediately before moving the folder, in case a new client started.
    static bool Idle(string root)
    {
        try
        {
            using (File.Open(Path.Combine(root, Marker), FileMode.Open, FileAccess.Read, FileShare.None))
                return true;
        }
        catch (IOException) { return false; }
    }

    static void Install(string root, string work, string next, int pid, string previous, string pending)
    {
        using (var parent = Process.GetProcessById(pid))
        {
            Require(string.Equals(parent.MainModule.FileName, Path.Combine(root, App), StringComparison.OrdinalIgnoreCase));
            Require(parent.Handle != IntPtr.Zero && Directory.Exists(next));
            using (var output = Console.OpenStandardOutput()) output.WriteByte(1);
            Require(parent.WaitForExit(180000));
        }

        string backup = Path.Combine(work, "previous");
        bool saved = false, moved = false;
        try
        {
            Require(Verify(root) == previous && Verify(next) == pending && Idle(root));
            Move(root, backup);
            saved = true;
            Move(next, root);
            moved = true;
            Launch(root);
        }
        catch
        {
            // If rollback itself fails, always leave the backup in place.
            if (moved) Move(root, next);
            if (saved) Move(backup, root);
            if (Verify(root) == previous) Launch(root);
            throw;
        }
        if (Verify(backup) == previous) Directory.Delete(backup, true);
        Directory.Delete(work);
    }

    static int Main(string[] args)
    {
        try
        {
            string root = Path.GetFullPath(args[1]);
            Require(File.Exists(Path.Combine(root, App)) &&
                File.Exists(Path.Combine(root, "resources/app/package.json")));
            if (args[0] == "record")
            {
                File.WriteAllText(Path.Combine(root, Marker), Fingerprint(root));
                return 0;
            }
            string work = Path.GetFullPath(args[2]);
            try
            {
                if (Environment.OSVersion.Platform == PlatformID.Win32NT)
                {
                    var kind = new DriveInfo(Path.GetPathRoot(root)).DriveType;
                    Require(kind == DriveType.Fixed || kind == DriveType.Removable);
                }
                CheckDirectory(root);
                CheckDirectory(work);
            }
            catch { return 2; }
            Require(Path.GetDirectoryName(root) == Path.GetDirectoryName(work) &&
                root != work && Path.GetFileName(work).StartsWith(".docamole-"));
            string next = Path.Combine(work, "next");
            if (args[0] == "prepare")
            {
                string previous;
                try { previous = Verify(root); } catch { return 2; }
                Extract(args[3], args[4], next);
                Console.WriteLine(previous + " " + Verify(next));
            }
            else
            {
                Require(args[0] == "install");
                if (!Idle(root)) return 2;
                Install(root, work, next, int.Parse(args[3]), args[4], args[5]);
            }
            return 0;
        }
        catch { return 1; }
    }
}
