// 仅修改用户选择的官方 Windows 版 app/client.json 的 updateBase。
// 不联网，不改主程序、引擎、缓存、账号、数据格式或校验逻辑。
using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using System.Drawing;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Linq;
using System.Reflection;

[assembly: AssemblyTitle("Kitsuna 数据兼容补丁")]
[assembly: AssemblyVersion("2.0.0.0")]
[assembly: AssemblyDescription("为旧版 Kitsuna 设置兼容的游戏数据地址")]

[DataContract]
sealed class Client {
    [DataMember] public string repo { get; set; }
    [DataMember] public string version { get; set; }
    [DataMember] public string updateBase { get; set; }
    [DataMember] public int dataFormat { get; set; }
    [DataMember] public int format { get; set; }
}

static class KitsunaDataPatch {
    const string Site = "https://nonenicht.github.io/fgo_kitsuna/data/";
    const string Title = "Kitsuna 数据兼容补丁";
    static readonly Encoding UTF8 = new UTF8Encoding(false, true);
    static readonly Regex Property = new Regex("(\"updateBase\"\\s*:\\s*\")([^\"]*)(\")");
    static void CheckPath(string file) {
        if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0)
            throw new InvalidOperationException("请直接选择文件所在的原始目录，不能通过链接修改配置。");
    }
    static byte[] Read(string file) {
        CheckPath(file);
        if (new FileInfo(file).Length > 65536) throw new InvalidDataException("配置文件大小异常。");
        return File.ReadAllBytes(file);
    }
    static Client Parse(byte[] bytes) {
        using (var stream = new MemoryStream(bytes))
            return (Client)new DataContractJsonSerializer(typeof(Client)).ReadObject(stream);
    }
    static byte[] Rewrite(byte[] bytes, string from, string to) {
        string text = UTF8.GetString(bytes);
        var hits = Property.Matches(text);
        if (hits.Count != 1 || hits[0].Groups[2].Value != from) throw new InvalidDataException("更新地址不唯一或已自行修改，未写入。");
        var value = hits[0].Groups[2];
        var output = UTF8.GetBytes(text.Remove(value.Index, value.Length).Insert(value.Index, to));
        if (Parse(output).updateBase != to) throw new InvalidDataException("更新地址写入检查失败。");
        return output;
    }
    static string Run(string dir, bool restore) {
        dir = Path.GetFullPath(dir);
        CheckPath(dir);
        var app = Path.Combine(dir, "app");
        var path = Path.Combine(app, "client.json");
        if (!File.Exists(Path.Combine(dir, "Kitsuna.exe")) || !File.Exists(path)) {
            if (File.Exists(Path.Combine(dir, "fgo-kitsuna-v0.1.0-windows-x64.exe")) ||
                File.Exists(Path.Combine(dir, "fgo-kitsuna-v0.1.1-windows-x64.exe")))
                return "v0.1.x 直接读取原网址，兼容由服务器提供，无须安装。旧版界面能显示的关卡种类仍受原有功能限制。";
            throw new InvalidDataException("请选择解压后同时包含 Kitsuna.exe 和 app 文件夹的目录。");
        }
        CheckPath(app);
        byte[] before = Read(path);
        var info = Parse(before);
        var bundled = Parse(Read(Path.Combine(app, "web", "data", "version.json")));
        int format = info.dataFormat;
        if (info.repo != "nonenicht/fgo_kitsuna" || format < 2 || format > 7 ||
            format != bundled.format || !Regex.IsMatch(info.version ?? "", @"^\d+\.\d+\.\d+[-.A-Za-z0-9]*$"))
            throw new InvalidDataException("这份程序的来源、数据格式或随包清单不匹配，未写入。");
        string label = "Kitsuna v" + info.version + "（格式 " + format + "）\r\n";
        string target = format == 6 ? Site : Site + "compat/" + format + "/";
        if (info.updateBase != Site && info.updateBase != target)
            throw new InvalidDataException("检测到自定义更新地址，已保留原配置。");
        var backup = path + ".before-data-patch.bak";
        if (format == 6 || (info.updateBase == target && !restore))
            return label + "已经使用兼容地址，无须修改。打开程序即可检查新数据。";
        byte[] after;
        if (restore) {
            if (info.updateBase == Site) return label + "已使用原地址。";
            if (!File.Exists(backup)) throw new InvalidDataException("没有本补丁的备份。新版自带的兼容地址无须还原。");
            after = Read(backup);
            if (!before.SequenceEqual(Rewrite(after, Site, target)))
                throw new InvalidDataException("配置与补丁备份不匹配，请检查是否已替换过程序。");
        } else {
            after = Rewrite(before, Site, target);
            if (File.Exists(backup)) {
                if (!before.SequenceEqual(Read(backup))) throw new InvalidDataException("已有不同版本的备份，未覆盖。");
            } else {
                using (var output = new FileStream(backup, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    output.Write(before, 0, before.Length);
            }
        }
        string tmp = Path.Combine(app, "update-" + Guid.NewGuid().ToString("N") + ".tmp");
        try {
            using (var output = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                output.Write(after, 0, after.Length);
            if (!before.SequenceEqual(Read(path))) throw new IOException("写入前配置已变化，请关闭程序再试。");
            File.Replace(tmp, path, null);
        } finally {
            if (File.Exists(tmp)) File.Delete(tmp);
        }
        return label + (restore ? "已还原原地址。" : "已设置兼容地址。重新打开 Kitsuna 后会检查新数据。\r\n原配置备份在 app\\client.json.before-data-patch.bak。");
    }
    [STAThread]
    static int Main(string[] args) {
        if (args.Length != 0) {
            if (args.Length != 2 || (args[0] != "--apply" && args[0] != "--restore")) return 2;
            try { Console.WriteLine(Run(args[1], args[0] == "--restore")); return 0; }
            catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
        }
        Application.EnableVisualStyles();
        using (var form = new Form { Text = Title, StartPosition = FormStartPosition.CenterScreen,
            AutoScaleMode = AutoScaleMode.Dpi, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false,
            Font = new Font("Microsoft YaHei UI", 10), ClientSize = new Size(550, 222) }) {
            var text = new Label { Left = 20, Top = 18, Width = 510, Height = 85,
                Text = "请先关闭 Kitsuna，选择包含 Kitsuna.exe 的文件夹。\r\n只修改游戏数据的下载地址，自动备份原配置。程序、引擎、账号和设置不变。v0.1.x 和 v1.3.1 无须安装。" };
            var folder = new TextBox { Left = 20, Top = 110, Width = 395 };
            var here = AppDomain.CurrentDomain.BaseDirectory;
            if (File.Exists(Path.Combine(here, "Kitsuna.exe"))) folder.Text = here;
            var browse = new Button { Left = 422, Top = 108, Width = 106, Height = 32, Text = "选择目录" };
            browse.Click += delegate {
                using (var dlg = new FolderBrowserDialog { Description = "请选择包含 Kitsuna.exe 的目录", ShowNewFolderButton = false })
                    if (dlg.ShowDialog(form) == DialogResult.OK) folder.Text = dlg.SelectedPath;
            };
            var apply = new Button { Left = 20, Top = 161, Width = 170, Height = 38, Text = "应用兼容补丁" };
            var restore = new Button { Left = 210, Top = 161, Width = 140, Height = 38, Text = "还原原地址" };
            var close = new Button { Left = 388, Top = 161, Width = 140, Height = 38, Text = "退出" };
            close.Click += delegate { form.Close(); };
            EventHandler run = delegate(object sender, EventArgs e) {
                try {
                    string dir = folder.Text.Trim().Trim('"');
                    if (dir.Length == 0) { browse.PerformClick(); dir = folder.Text.Trim(); if (dir.Length == 0) return; }
                    MessageBox.Show(form, Run(dir, sender == restore), Title, MessageBoxButtons.OK, MessageBoxIcon.Information);
                } catch (Exception err) {
                    MessageBox.Show(form, err.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            };
            apply.Click += run; restore.Click += run;
            form.Controls.AddRange(new Control[] { text, folder, browse, apply, restore, close });
            form.AcceptButton = apply; form.CancelButton = close;
            Application.Run(form);
        }
        return 0;
    }
}
