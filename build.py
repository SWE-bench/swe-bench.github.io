#!/usr/bin/env python3
import datetime
import os
import json
import re
import pathlib
import shutil
from flask import Flask
from flask_flatpages import FlatPages
from jinja2 import Environment, FileSystemLoader, select_autoescape


ROOT = pathlib.Path(__file__).parent
TEMPLATES = ROOT / "templates"
DIST = ROOT / "dist"

def get_pages():
    pages = {}
    pages_dir = TEMPLATES / "pages"
    for file in pages_dir.glob("*.html"):
        template_path = f"pages/{file.name}"
        output_file = file.name
        pages[template_path] = output_file
    return pages

PAGES = get_pages()


def parse_frontmatter(content):
    """Parse YAML-style frontmatter from markdown content."""
# Set up Flask app for FlatPages
app = Flask(__name__)
app.config['FLATPAGES_ROOT'] = str(ROOT / 'data' / 'posts')
app.config['FLATPAGES_EXTENSION'] = '.md'
app.config['FLATPAGES_MARKDOWN_EXTENSIONS'] = [
    'extra',
    'codehilite',
    'fenced_code',
    'attr_list',
    'md_in_html',
    'admonition',
    'pymdownx.details',
    'pymdownx.superfences',
    'pymdownx.highlight',
    'pymdownx.inlinehilite',
    'pymdownx.snippets',
]
pages_obj = FlatPages(app)


def load_blog_posts():
    """Load blog posts using FlatPages."""
    with app.app_context():
        posts = []
        for page in pages_obj:
            # Extract title from first H1 in content if not in meta
            title = page.meta.get('title', page.path)
            if not title or title == page.path:
                # Try to extract from first H1 in HTML
                h1_match = re.search(r'<h1>(.*?)</h1>', page.html)
                if h1_match:
                    title = h1_match.group(1)
            
            # Handle authors - can be list or string
            authors = page.meta.get('authors', '')
            if isinstance(authors, list):
                authors = ', '.join(authors)
            
            # Handle categories
            categories = page.meta.get('categories', [])
            if isinstance(categories, list):
                categories = ', '.join(categories)
            
            post = {
                'slug': page.path,
                'title': title,
                'date': page.meta.get('date', ''),
                'description': page.meta.get('description', ''),
                'authors': authors,
                'categories': categories,
                'html': page.html,
                # Optional per-post assets, e.g. interactive figures
                'extra_css': page.meta.get('extra_css', []),
                'extra_js': page.meta.get('extra_js', []),
            }
            # "[Project] Title" -> tag + short title for the blog list
            m = re.match(r'\[([^\]]+)\]\s*(.*)', title)
            post['tag'], post['short_title'] = (m.group(1), m.group(2)) if m else ('', title)
            d = post['date']
            post['display_date'] = d.strftime('%b %-d, %Y') if hasattr(d, 'strftime') else str(d)
            posts.append(post)
        # Sort by date (newest first)
        posts.sort(key=lambda x: x['date'], reverse=True)
        return posts



def image_aspect(path: pathlib.Path):
    """Width / height of a PNG, GIF, JPEG or SVG, read from its header; None if unknown.
    Used to square up leaderboard logos (see agentLogo in js/mainResults.js)."""
    try:
        data = path.read_bytes()
    except OSError:
        return None
    w = h = None
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
        w, h = int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    elif data[:6] in (b"GIF87a", b"GIF89a"):
        w, h = int.from_bytes(data[6:8], "little"), int.from_bytes(data[8:10], "little")
    elif data[:2] == b"\xff\xd8":
        i = 2
        while i + 9 < len(data):
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                h, w = int.from_bytes(data[i + 5:i + 7], "big"), int.from_bytes(data[i + 7:i + 9], "big")
                break
            i += 2 + int.from_bytes(data[i + 2:i + 4], "big")
    elif path.suffix.lower() == ".svg":
        head = data[:4000].decode("utf-8", "ignore")
        tag = re.search(r"<svg\b[^>]*>", head)
        if tag:
            vb = re.search(r'viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)', tag.group(0))
            ww = re.search(r'\swidth="([\d.]+)', tag.group(0))
            hh = re.search(r'\sheight="([\d.]+)', tag.group(0))
            if vb:
                w, h = float(vb.group(1)), float(vb.group(2))
            elif ww and hh:
                w, h = float(ww.group(1)), float(hh.group(1))
    return round(w / h, 3) if w and h else None


def logo_aspects() -> dict:
    """Aspect ratio of every image the leaderboard may show as a logo."""
    out = {}
    for folder in ("img/logos", "img/agents", "img/orgs"):
        for f in sorted((ROOT / folder).glob("*")):
            a = image_aspect(f)
            if a:
                out[f"{folder}/{f.name}"] = a
    a = image_aspect(ROOT / "img/mini-icon.svg")
    if a:
        out["img/mini-icon.svg"] = a
    return out


# Fields the Analysis page (viewer.html) shows for one submission. The full
# leaderboard data is ~4 MB, mostly per-instance details, which the page fetches
# for the one submission it shows instead.
VIEWER_FIELDS = (
    "name", "model_display", "model_org", "reasoning_effort", "agent", "agent_org",
    "resolved", "date", "trajs_docent", "instance_cost", "instance_calls", "logo",
    "site", "os_model", "checked", "folder", "repo", "repo_commit",
)

# Set to a folder of migrated submission repos (named <split>_<id>) to preview the
# trajectory viewer before those repos are pushed: they are linked into
# dist/local-repos/ and trace.html reads from there instead of GitHub.
LOCAL_REPOS = os.environ.get("SWEBENCH_LOCAL_REPOS")


# Where each run's trajectory file is and what format it's in (data/build_trace_index.py).
TRACE_INDEX = ROOT / "data" / "trace_index.json"


def viewer_data(leaderboards: list) -> dict:
    """{board (lowercase): {folder: {field: value}}} for the Analysis and trajectory pages."""
    trace = json.loads(TRACE_INDEX.read_text()) if TRACE_INDEX.exists() else {}
    out = {}
    for lb in leaderboards:
        name = lb["name"].lower()
        board = out.setdefault(name, {})
        for item in lb["results"]:
            if not item.get("folder"):
                continue
            board[item["folder"]] = {k: item.get(k) for k in VIEWER_FIELDS if item.get(k) not in (None, "")}
            if item["folder"] in trace.get(name, {}):
                board[item["folder"]]["trace"] = trace[name][item["folder"]]
    return out

def main() -> None:
    # set up Jinja environment
    env = Environment(
        loader=FileSystemLoader(TEMPLATES),
        autoescape=select_autoescape(["html"])
    )
    
    # start fresh each run
    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.mkdir()
    
    # copy static assets
    if (ROOT / "css").exists():
        shutil.copytree(ROOT / "css", DIST / "css")
    if (ROOT / "img").exists():
        shutil.copytree(ROOT / "img", DIST / "img")
    if (ROOT / "js").exists():
        shutil.copytree(ROOT / "js", DIST / "js")
    
    # Copy blog post assets (images, etc.)
    posts_data_dir = ROOT / "data" / "posts"
    if posts_data_dir.exists():
        for item in posts_data_dir.iterdir():
            if item.is_dir():
                # Copy image directories for blog posts
                dest = DIST / "img" / "blog" / item.name
                dest.parent.mkdir(parents=True, exist_ok=True)
                if dest.exists():
                    shutil.rmtree(dest)
                shutil.copytree(item, dest)
    
    # Data files fetched client-side
    (DIST / "data").mkdir(exist_ok=True)
    shutil.copy(ROOT / "data" / "swe_papers.json", DIST / "data" / "swe_papers.json")

    if (ROOT / "favicon.ico").exists():
        shutil.copy(ROOT / "favicon.ico", DIST / "favicon.ico")
    if (ROOT / "CNAME").exists():
        shutil.copy(ROOT / "CNAME", DIST / "CNAME")
    else:
        raise FileNotFoundError("CNAME file not found. Please create a CNAME file in the root directory.")
    
    # load data
    with open(ROOT / "data/leaderboards.json", "r") as f:
        leaderboards = json.load(f)
    with open(ROOT / "data/press.json", "r") as f:
        press = json.load(f)
        press = sorted(press, key=lambda x: x["date"], reverse=True)
    with open(ROOT / "data/model_releases.json", "r") as f:
        model_releases = sorted(json.load(f), key=lambda x: x["date"], reverse=True)
    for item in model_releases:
        item["display_date"] = datetime.date.fromisoformat(item["date"]).strftime("%b %Y")
        item["year"] = item["date"][:4]
    # One expandable row per lab, most entries first
    model_groups = {}
    for item in model_releases:
        model_groups.setdefault(item["lab"], []).append(item)
    model_groups = [
        {"lab": lab, "entries": items}
        for lab, items in sorted(model_groups.items(), key=lambda kv: (-len(kv[1]), kv[0]))
    ]
    for item in press:
        item["display_date"] = datetime.date.fromisoformat(item["date"]).strftime("%b %-d, %Y")
        item["year"] = item["date"][:4]
        yt = re.search(r"(?:v=|youtu\.be/)([\w-]{11})", item["link"])
        item["youtube_id"] = yt.group(1) if yt else None
    
    # Load blog posts
    posts = load_blog_posts()
    
    # render all pages
    for tpl_name, out_name in PAGES.items():
        # Skip blog and post templates - they're handled separately
        if out_name in ['blog.html', 'post.html']:
            continue
            
        tpl = env.get_template(tpl_name)
        html = tpl.render(
            title="SWE-bench",
            base_path="",
            leaderboards=leaderboards["leaderboards"] if isinstance(leaderboards, dict) else leaderboards,
            press=press,
            model_groups=model_groups,
            logo_aspects=logo_aspects(),
            viewer_data=viewer_data(leaderboards["leaderboards"] if isinstance(leaderboards, dict) else leaderboards) if out_name in ("viewer.html", "trace.html") else None,
            trace_local=bool(LOCAL_REPOS),
        )
        (DIST / out_name).write_text(html)
        print(f"built {out_name}")
    
    if LOCAL_REPOS:
        (DIST / "local-repos").symlink_to(pathlib.Path(LOCAL_REPOS).resolve(), target_is_directory=True)
        print(f"linked local-repos -> {LOCAL_REPOS}")

    # Render blog listing page
    if posts:
        blog_tpl = env.get_template('pages/blog.html')
        blog_html = blog_tpl.render(
            title="SWE-bench Blog",
            posts=posts,
            leaderboards=leaderboards["leaderboards"] if isinstance(leaderboards, dict) else leaderboards,
            press=press,
        )
        (DIST / "blog.html").write_text(blog_html)
        print(f"built blog.html")
        
        # Render individual blog posts at root level (not in subdirectory)
        post_tpl = env.get_template('pages/post.html')
        for post in posts:
            # Fix image paths in HTML to point to img/blog/
            # Replace image paths like "250820-mini-roulette/image.svg" with "img/blog/250820-mini-roulette/image.svg"
            post['html'] = re.sub(
                r'src="([^/"]+)/([^"]+)"',
                r'src="img/blog/\1/\2"',
                post['html']
            )
            
            post_html = post_tpl.render(
                title=f"{post['title']}",
                post=post,
                leaderboards=leaderboards["leaderboards"] if isinstance(leaderboards, dict) else leaderboards,
                press=press,
            )
            (DIST / f"post-{post['slug']}.html").write_text(post_html)
            print(f"built post-{post['slug']}.html")
    
    print("All pages generated successfully!")


if __name__ == "__main__":
    main()
