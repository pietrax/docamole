class Mdpress < Formula
  desc "Turn Markdown into branded PDF and editable Word documents"
  homepage "https://github.com/pietrax/mdpress"
  url "https://github.com/pietrax/mdpress.git", tag: "v1.1.0"
  version "1.1.0"
  license "MIT"
  head "https://github.com/pietrax/mdpress.git", branch: "main"

  depends_on "node"
  depends_on "pandoc"
  depends_on "typst"

  def install
    system "npm", "ci", "--no-audit", "--no-fund"
    system "npm", "run", "build"
    system "npm", "prune", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"
    libexec.install %w[assets bin dist node_modules package.json templates skills docs examples]
    (bin/"mdpress").write_env_script libexec/"bin/mdpress.js", PATH: "#{Formula["node"].opt_bin}:$PATH"
  end

  test do
    ENV["MDPRESS_HOME"] = testpath/"settings"
    system bin/"mdpress", "doctor"
    (testpath/"brief.md").write("# Readiness\n\nReady for review.\n")
    system bin/"mdpress", "render", testpath/"brief.md", "--offline", "-t", "report@1", "-f", "pdf,docx"
    assert_path_exists testpath/"brief.pdf"
    assert_path_exists testpath/"brief.docx"
  end
end
