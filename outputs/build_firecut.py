"""Build a local Premiere panel from the verified FireCut 1.2.41 Mac package."""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from xml.etree import ElementTree

PACKAGE_SHA256 = "885b198cdc8861aa30d2b0aeb43bf8107154606c45026747faedc124206bd2c3"
EXTENSION_ID = "local.vivek.firecut1241"
MENU = "FireCut 1.2.41 (Local)"
MANIFEST = Path("CSXS/manifest.xml")
EXTENSIONS = Path("Library/Application Support/Adobe/CEP/extensions")


def digest(path):
    with path.open("rb") as file:
        checksum = hashlib.sha256()
        for block in iter(lambda: file.read(1024 * 1024), b""):
            checksum.update(block)
        return checksum.hexdigest()


def inventory(root):
    return {
        str(item.relative_to(root)): ("symlink " + os.readlink(item) if item.is_symlink() else digest(item))
        for item in root.rglob("*") if item.is_symlink() or item.is_file()
    }


def build(pkg, destination):
    if digest(pkg) != PACKAGE_SHA256:
        raise ValueError("Expected the verified FireCut 1.2.41 macOS package.")
    if os.path.lexists(destination):
        raise FileExistsError(f"Keeping the existing folder at {destination}")
    with tempfile.TemporaryDirectory() as temp:
        unpacked = Path(temp) / "unpacked"
        subprocess.run(["/usr/sbin/pkgutil", "--expand-full", str(pkg), str(unpacked)], check=True)
        src = unpacked / "FireCut.pkg/Payload" / EXTENSIONS / "com.firecut.base"
        source_files = inventory(src)
        manifest = (src / MANIFEST).read_text().replace("com.firecut.base", EXTENSION_ID)
        manifest = manifest.replace("<Menu>FireCut</Menu>", f"<Menu>{MENU}</Menu>")
        xml = ElementTree.fromstring(manifest)
        if (xml.get("ExtensionBundleVersion") != "1.2.41"
                or xml.get("ExtensionBundleId") != EXTENSION_ID
                or [node.get("Id") for node in xml.findall(".//Extension")] != [EXTENSION_ID] * 2
                or xml.findtext(".//Menu") != MENU
                or not (src / xml.findtext(".//MainPath")).is_file()):
            raise ValueError("Unexpected extension manifest.")
        destination.mkdir()
        for item in src.iterdir():
            if item.name in ("META-INF", "CSXS"):
                continue
            target = destination / item.name
            if item.is_dir():
                shutil.copytree(item, target, symlinks=True)
            else:
                shutil.copy2(item, target)
        expected = {k: v for k, v in source_files.items() if k not in (str(MANIFEST), "META-INF/signatures.xml")}
        if inventory(destination) != expected:
            raise RuntimeError("Incomplete copy. The panel has not been registered.")
        (destination / MANIFEST).parent.mkdir()
        (destination / MANIFEST).write_text(manifest)
        if (destination / MANIFEST).read_text() != manifest:
            raise RuntimeError("Manifest verification failed.")
        print(f"Verified {len(expected)} unchanged payload entries and the new manifest at {destination}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path)
    parser.add_argument("--install", action="store_true", help="Create a separate panel in your Adobe CEP folder.")
    args = parser.parse_args()
    parent = Path.home() / EXTENSIONS if args.install else Path.cwd()
    build(args.package.resolve(), parent / EXTENSION_ID)
