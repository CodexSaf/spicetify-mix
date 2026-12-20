using System;
using System.IO;
using System.Diagnostics;
using System.Reflection;
using System.Windows.Forms;

class MixWindows {
    [STAThread]
    static void Main() {
        try {
            string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CODEXSAF", "Mix");
            Directory.CreateDirectory(dir);
            string file = Path.Combine(dir, "Mix.html");
            using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream("Mix.html"))
            using (var output = File.Create(file)) source.CopyTo(output);
            foreach (var root in new[]{Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles}) {
                string edge = Path.Combine(Environment.GetFolderPath(root), @"Microsoft\Edge\Application\msedge.exe");
                if (!File.Exists(edge)) continue;
                Process.Start(edge, "--app=\"" + new Uri(file).AbsoluteUri + "\" --window-size=660,840");
                return;
            }
            Process.Start(file);
        } catch (Exception e) {
            MessageBox.Show(e.Message, "Mix by CODEXSAF", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
