"""Launch a freshly built bundle as a stdio client, using a disposable project."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile


HERE = Path(__file__).resolve().parent


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def request(number, method, **params):
    return {"jsonrpc": "2.0", "id": number, "method": method, "params": params}


def exercise(app, project, manifest):
    config = manifest["server"]["mcp_config"]
    env = {k: v for k, v in os.environ.items()
           if not k.startswith(("DOCAMOLE_", "MDPRESS_"))}
    env["DOCAMOLE_HOME"] = str(project.parent / "settings")
    env.update({k: v.replace("${user_config.project}", str(project))
                for k, v in config["env"].items()})
    check(env["DOCAMOLE_MCP_ROOT"] == str(project), "Wrong project binding")
    command = [config["command"], *(arg.replace("${__dirname}", str(app))
                                    for arg in config["args"])]
    options = dict(file="review.md", template="report", formats=["pdf", "docx"], output="review-r1")
    messages = [
        request(1, "initialize", protocolVersion="2025-11-25", capabilities={},
                clientInfo={"name": "bundle-test", "version": "1.0"}),
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        request(2, "tools/list"),
        request(3, "tools/call", name="docamole_list_templates", arguments={}),
        request(4, "tools/call", name="docamole_render", arguments=options),
        request(5, "tools/call", name="docamole_render", arguments=options),
    ]
    response = subprocess.run(
        command, cwd=project.parent, env=env, text=True, timeout=120, check=True,
        input="".join(json.dumps(msg) + "\n" for msg in messages), stdout=subprocess.PIPE,
    )
    replies = [json.loads(line) for line in response.stdout.splitlines()]
    check(sorted(r["id"] for r in replies) == [1, 2, 3, 4, 5], replies)
    for reply in replies:
        check(reply.get("jsonrpc") == "2.0" and "result" in reply, reply)
    results = {r["id"]: r["result"] for r in replies}
    identity = {key: manifest[key] for key in ("name", "version")}
    check(results[1]["serverInfo"] == identity, results[1])
    check(sorted(t["name"] for t in results[2]["tools"]) ==
          sorted(t["name"] for t in manifest["tools"]), "Unexpected tools")
    check(any(t["slug"] == "report" for t in results[3]["structuredContent"]["templates"]),
          "Missing report template")
    check(not results[4].get("isError"), results[4])
    check(results[4]["structuredContent"]["outputs"] == ["review-r1.pdf", "review-r1.docx"],
          results[4])
    check(results[5].get("isError") and "already exists" in results[5]["content"][0]["text"],
          "Duplicate export should be refused")


def smoke():
    dist = HERE / "dist"
    manifest = json.loads((HERE / "manifest.json").read_bytes())
    version = manifest["version"]
    bundle = dist / f"docamole-{version}.mcpb"
    server = json.loads((dist / "server.json").read_bytes())
    digest = hashlib.sha256(bundle.read_bytes()).hexdigest()
    check(server["version"] == version and server["packages"][0]["fileSha256"] == digest,
          "Registry metadata does not match the bundle")
    check(bundle.with_suffix(".mcpb.sha256").read_text().split() == [digest, bundle.name],
          "Invalid bundle checksum")
    with tempfile.TemporaryDirectory(prefix="docamole smoke ") as tmp:
        app = Path(tmp).resolve() / "bundle"
        project = app.parent / "test project"
        project.mkdir()
        (project / "review.md").write_text("# Review\n\nTwo spare vans at Riverside.\n")
        with zipfile.ZipFile(bundle) as archive:
            check(json.loads(archive.read("manifest.json")) == manifest, "Manifest mismatch")
            archive.extractall(app)
        exercise(app, project, manifest)
        pdf = (project / "review-r1.pdf").read_bytes()
        check(pdf.startswith(b"%PDF-") and pdf.rstrip().endswith(b"%%EOF"), "Invalid PDF")
        with zipfile.ZipFile(project / "review-r1.docx") as doc:
            check(b"Riverside" in doc.read("word/document.xml"), "Missing Word text")
    print("MCPB passed server identity, tools, template catalog, PDF, DOCX and overwrite checks.")


if __name__ == "__main__":
    smoke()
