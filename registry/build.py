"""Build the MCP bundle from a checksummed Docamole release with Python 3.10+."""

import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile
import zipfile


HERE = Path(__file__).resolve().parent
REPO = "https://github.com/pietrax/docamole"
INCLUDE = {"assets", "bin", "dist", "templates", "node_modules", "LICENSE",
           "package.json", "package-lock.json"}


def pack(archive, manifest):
    """Sort entries, fix timestamps and store bytes independently of zlib versions."""
    info = json.loads(manifest)
    prefix = f"docamole-{info['version']}/"
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_STORED) as bundle:
        def add(name, data, executable=False):
            entry = zipfile.ZipInfo(name, (2000, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = (0o100755 if executable else 0o100644) << 16
            bundle.writestr(entry, data)

        add("manifest.json", manifest)
        files = {}
        for item in archive:
            if item.isdir():
                continue
            if not item.isfile() or not item.name.startswith(prefix):
                raise ValueError(f"Unexpected release entry {item.name}")
            name = item.name[len(prefix):]
            parts = name.split("/")
            if any(part in {"", ".", ".."} for part in parts) or "\\" in name or ":" in name:
                raise ValueError(f"Unsafe release path {name}")
            if parts[0] not in INCLUDE:
                continue
            if name in files:
                raise ValueError(f"Duplicate release entry {name}")
            data = archive.extractfile(item).read()
            if name == "package.json":
                package = json.loads(data)
                if any(package[key] != info[key] for key in ("name", "version", "license")):
                    raise ValueError("Package and manifest metadata differ")
            files[name] = (data, item.mode & 0o111)

        required = {info["icon"], info["server"]["entry_point"], "package.json",
                    "LICENSE", "dist/cli/index.js", "assets/filters/offline.lua"}
        if required - files.keys():
            raise ValueError(f"Missing files: {sorted(required - files.keys())}")
        for name in sorted(files):
            add(name, *files[name])
    return buffer.getvalue()


def metadata(info, filename, digest):
    version = info["version"]
    return {
        "$schema": "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
        "name": "io.github.pietrax/docamole",
        "title": info["display_name"],
        "description": info["description"],
        "repository": {"url": REPO, "source": "github"},
        "websiteUrl": info["homepage"],
        "version": version,
        "packages": [{
            "registryType": "mcpb",
            "identifier": f"{REPO}/releases/download/v{version}/{filename}",
            "fileSha256": digest,
            "transport": {"type": "stdio"},
        }],
    }


def build(source):
    manifest = (HERE / "manifest.json").read_bytes()
    info = json.loads(manifest)
    stem = f"docamole-{info['version']}"
    if source.name != stem + ".tar.gz":
        raise ValueError(f"Expected {stem}.tar.gz")
    data = source.read_bytes()
    checksum = source.with_name(source.name + ".sha256").read_text().split()
    if checksum != [hashlib.sha256(data).hexdigest(), source.name]:
        raise ValueError("Release checksum mismatch")
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        bundle = pack(archive, manifest)
    digest = hashlib.sha256(bundle).hexdigest()
    filename = stem + ".mcpb"
    server = metadata(info, filename, digest)
    dest = HERE / "dist"
    dest.mkdir(exist_ok=True)
    (dest / filename).write_bytes(bundle)
    (dest / (filename + ".sha256")).write_text(f"{digest}  {filename}\n")
    (dest / "server.json").write_text(json.dumps(server, indent=2) + "\n")
    print(f"{filename}  {digest}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 registry/build.py release/docamole-2.0.0.tar.gz")
    build(Path(sys.argv[1]))
