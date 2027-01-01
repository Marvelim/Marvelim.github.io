#!/usr/bin/env python3
"""Index public Markdown posts for Notes. Run from the site root."""
from datetime import date
from pathlib import Path
import json
import re

from build_notes import parse_frontmatter


def dated_sections(text):
    """Index section permalinks written as [YYYY-MM-DD](#/note/slug) · Topic."""
    pattern = (r"^## (?P<title>[^\n]+)\n\s*"
               r"\[(?P<date>\d{4}-\d{2}-\d{2})\]\(#/note/(?P<slug>[\w-]+)\)"
               r" · (?P<category>[^\n]+)")
    sections = []
    for match in re.finditer(pattern, text, re.M | re.ASCII):
        section = match.groupdict()
        date.fromisoformat(section["date"])
        sections.append(section)
    return sections


def excerpt(text):
    """Use the first prose paragraph when there is no hand-written summary."""
    body = re.sub(r"\A---\s*\n.*?\n---\s*\n?", "", text, count=1, flags=re.S)
    body = re.sub(r"^```.*?^```[^\n]*|\$\$.*?\$\$", "\n\n", body, flags=re.M | re.S)
    for paragraph in re.split(r"\n\s*\n", body):
        paragraph = re.sub(r"^#{1,6}\s+.*$", "", paragraph, flags=re.M)
        if re.match(r"^ {0,3}>[ \t]*\[!takeaway(?:-[a-z]+)?\]", paragraph.lstrip(), re.I):
            paragraph = re.sub(r"^ {0,3}>[ \t]?", "", paragraph.lstrip().partition("\n")[2], flags=re.M)
        paragraph = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", paragraph)
        paragraph = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", paragraph)
        paragraph = re.sub(r"<[^>]+>|\*\*|__|`", "", paragraph)
        line = " ".join(paragraph.split())
        if line:
            return line if len(line) <= 180 else line[:179].rstrip() + "…"
    return ""


def build_index(root=Path(".")):
    posts = []
    for path in sorted((root / "content/posts").glob("*.md")):
        text = path.read_text(encoding="utf-8")
        meta = parse_frontmatter(text)
        if meta.get("draft", "").lower() == "true":
            continue
        if not re.fullmatch(r"[a-zA-Z0-9_-]+", path.stem):
            raise ValueError(f"{path}: use letters, numbers, hyphens or underscores in the filename.")
        day = meta.get("date", "")
        try:
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
                raise ValueError
            date.fromisoformat(day)
        except ValueError:
            raise ValueError(f"{path}: add a valid date in YYYY-MM-DD format.") from None
        posts.append({
            "slug": path.stem,
            "title": meta.get("title", "").strip() or path.stem,
            "date": day,
            "category": meta.get("category") or meta.get("course") or "Uncategorized",
            "summary": meta.get("summary") or excerpt(text),
        })
        sections = dated_sections(text)
        if sections:
            posts[-1]["sections"] = sections
    slugs = set()
    for post in posts:
        for entry in [post, *post.get("sections", [])]:
            if entry["slug"] in slugs:
                raise ValueError(f"Duplicate note permalink: {entry['slug']}")
            slugs.add(entry["slug"])
    posts.sort(key=lambda post: (post["date"], post["slug"]), reverse=True)
    (root / "content/posts.json").write_text(
        json.dumps(posts, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Indexed {len(posts)} public post(s).")


if __name__ == "__main__":
    build_index()
