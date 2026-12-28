"""Merge edits from the writing folder and GitHub before mirroring public content."""
from pathlib import Path
import re
import shutil
import subprocess
import sys


def only_added_metadata(local, remote):
    """Allow annotating a new online post only if every original byte is intact."""
    if local.suffix != ".md":
        return False
    head, separator, body = local.read_bytes().partition(b"\n---\n")
    if not separator or not head.startswith(b"---\n"):
        return False
    original = re.sub(rb"\n(?:category|summary):[^\r\n]*", b"", head)
    return original + separator + body == remote.read_bytes()


def sync(source, repo, base):
    folder = Path("content/posts")
    tree = subprocess.check_output(["git", "ls-tree", "-r", "-z", base, "--", str(folder)], cwd=repo)
    baseline = {}
    for entry in tree.decode().split("\0"):
        if entry:
            info, name = entry.split("\t", 1)
            baseline[Path(name)] = info.split()[2]

    def files(root):
        result = {}
        for path in (root / folder).rglob("*"):
            if path.is_symlink():
                raise SystemExit(f"Refusing to sync a symlink: {path}")
            if path.is_file() and path.name != ".DS_Store":
                result[path.relative_to(root)] = subprocess.check_output(
                    ["git", "hash-object", str(path)], cwd=repo, text=True).strip()
        return result

    local, remote = files(source), files(repo)
    pull, conflicts = [], []
    for name in local.keys() | remote.keys():
        here, there, old = local.get(name), remote.get(name), baseline.get(name)
        if here == there:
            continue
        if there and (here is None or here == old):
            pull.append(name)
        elif here and there and old is None and only_added_metadata(source / name, repo / name):
            continue
        elif there != old:
            conflicts.append(name)
    if conflicts:
        raise SystemExit("Resolve divergent or remotely deleted notes before pushing:\n" +
                         "\n".join(str(p) for p in sorted(conflicts)))
    for name in pull:
        (source / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(repo / name, source / name)
        print("Downloaded", name)


if __name__ == "__main__":
    sync(Path.cwd(), Path(sys.argv[1]), sys.argv[2])
