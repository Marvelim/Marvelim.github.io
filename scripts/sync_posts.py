"""Merge edits from the writing folder and GitHub before mirroring public content."""
from pathlib import Path
import shutil
import subprocess
import sys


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
