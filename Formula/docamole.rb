class Docamole < Formula
  desc "Turn Markdown into branded PDF and editable Word documents"
  homepage "https://github.com/pietrax/docamole"
  url "https://github.com/pietrax/docamole.git", tag: "v2.0.0"
  version "2.0.0"
  license "MIT"
  head "https://github.com/pietrax/docamole.git", branch: "main"

  depends_on "node"
  depends_on "pandoc"
  depends_on "typst"

  def install
    system "npm", "ci", "--no-audit", "--no-fund"
    system "npm", "run", "build"
    system "npm", "prune", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"
    libexec.install %w[assets bin dist node_modules package.json templates skills docs examples]
    %w[docamole mdpress].each do |command|
      (bin/command).write_env_script libexec/"bin/#{command}.js", PATH: "#{Formula["node"].opt_bin}:$PATH"
    end
  end

  test do
    ENV["DOCAMOLE_HOME"] = testpath/"settings"
    assert_equal shell_output("#{bin}/docamole --version"), shell_output("#{bin}/mdpress --version")
    system bin/"docamole", "doctor"
    (testpath/"brief.md").write("# Readiness\n\nReady for review.\n")
    system bin/"docamole", "render", testpath/"brief.md", "--offline", "-t", "report@1", "-f", "pdf,docx"
    assert_path_exists testpath/"brief.pdf"
    assert_path_exists testpath/"brief.docx"
  end
end
