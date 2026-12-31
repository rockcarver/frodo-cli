#!/usr/bin/env python3
"""Checks the links and anchors of the markdown files of a repository.

Run from the repository root:

  python3 .claude/skills/prepare-a-major-release/check-links.py --tag v6.0.0 \
    [--also frodo-lib=../frodo-lib] [--absolute FILE ...] [--external] [FILE ...]

Without FILE it reads every tracked markdown file, except the changelog, the
decision records, the tests and the generated API docs. GitHub links to `main`,
`HEAD` and the tag given with --tag are resolved against the working tree, so
the links of a release can be checked before the tag exists. --absolute names
a text that is read away from the repository (the release text, the README that
npm shows), where a relative link is an error. --external also requests every
other URL. Exit code 1 when something is found.
"""
import argparse
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

# GitHub shows a markdown file of about this size or more as raw text: links
# into it lose their anchors.
RENDER_LIMIT = 500_000
LINK = re.compile(
    r'\[(?:[^\[\]]|\[[^\]]*\])*\]\(\s*<?([^)\s>]*(?:\([^)]*\))?[^)\s>]*)>?(?:\s+"[^"]*")?\s*\)'
)
DEFINITION = re.compile(r'^\s*\[[^\]]+\]:\s*<?(\S+?)>?(?:\s|$)')
ATTRIBUTE = re.compile(r'(?:href|src)=["\']([^"\']+)')
BARE = re.compile(r'https?://[^\s<>"\'`)\]|]+')
SKIP = re.compile(r'(^|/)(decisions|test|node_modules|docs/media)/|(^|/)CHANGELOG\.md$')


def prose(path):
    """The lines of a file, with fenced code blocked out."""
    fence = None
    with open(path, encoding='utf-8', errors='replace') as handle:
        for line in handle.read().split('\n'):
            mark = re.match(r'^\s*(`{3,}|~{3,})', line)
            if fence:
                if mark and mark.group(1).startswith(fence):
                    fence = None
                yield ''
            elif mark:
                fence = mark.group(1)
                yield ''
            else:
                yield line


def slug(title):
    """The anchor GitHub gives a heading."""
    title = re.sub(r'!?\[([^\]]*)\]\([^)]*\)', r'\1', title)
    text = ''
    for part in re.split(r'(`[^`]*`)', title):
        if len(part) > 1 and part.startswith('`') and part.endswith('`'):
            text += part[1:-1]
        else:
            part = re.sub(r'<[^>]+>', '', part)
            part = re.sub(r'(?<!\w)(\*\*|__|\*|_)(.+?)\1(?!\w)', r'\2', part)
            text += part.replace('\\', '')
    return re.sub(r'[^\w\- ]', '', text.strip().lower()).replace(' ', '-')


ANCHORS = {}


def anchors(path):
    if path not in ANCHORS:
        found, seen = set(), {}
        for line in prose(path):
            heading = re.match(r'^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$', line)
            if heading:
                anchor = slug(heading.group(1))
                count = seen.get(anchor, 0)
                seen[anchor] = count + 1
                found.add(anchor if count == 0 else f'{anchor}-{count}')
            found.update(re.findall(r'<a\s+[^>]*?(?:name|id)=["\']([^"\']+)', line))
        ANCHORS[path] = found
    return ANCHORS[path]


def check_target(path, anchor):
    if not os.path.exists(path):
        return 'MISSING FILE'
    if os.path.isdir(path):
        path = os.path.join(path, 'README.md')
    if not anchor or not path.endswith('.md') or not os.path.exists(path):
        return None
    if os.path.getsize(path) >= RENDER_LIMIT:
        return 'ANCHOR INTO A FILE TOO BIG TO RENDER'
    if urllib.parse.unquote(anchor) not in anchors(path):
        return 'MISSING ANCHOR'
    return None


def status(url):
    for method in ('HEAD', 'GET'):
        request = urllib.request.Request(url, method=method, headers={'User-Agent': 'link-check'})
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                return response.status
        except urllib.error.HTTPError as error:
            code = error.code
        except (urllib.error.URLError, OSError, ValueError) as error:
            code = str(error)
    return code


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('files', nargs='*')
    parser.add_argument('--tag', required=True)
    parser.add_argument('--also', action='append', default=[], metavar='REPO=PATH')
    parser.add_argument('--absolute', action='append', default=[], metavar='FILE')
    parser.add_argument('--external', action='store_true')
    args = parser.parse_args()

    root = os.getcwd()

    def git(*command):
        return subprocess.run(['git', *command], capture_output=True, text=True, check=True).stdout

    this = git('remote', 'get-url', 'origin').strip().rstrip('/').split('/')[-1]
    repos = {this.removesuffix('.git'): root}
    repos.update(item.split('=', 1) for item in args.also)
    files = args.files or [f for f in git('ls-files', '*.md').split('\n') if f and not SKIP.search(f)]
    files = list(dict.fromkeys(files + args.absolute))
    ours = re.compile(
        r'https://github\.com/rockcarver/([\w.-]+?)/(?:blob|tree)/([^/#?]+)/?([^#?]*)(?:\?[^#]*)?(?:#(.*))?$'
    )

    problems, external, unchecked = [], {}, set()
    for name in files:
        for number, line in enumerate(prose(name), 1):
            line = re.sub(r'(`+)(?:(?!\1).)*?\1', 'code', line)
            links = LINK.findall(line) + DEFINITION.findall(line) + ATTRIBUTE.findall(line)
            for bare in BARE.findall(line):
                bare = bare.rstrip('.,;:*_')
                if not any(bare in link for link in links):
                    links.append(bare)
            for url in links:
                where = f'{name}:{number}'
                match = ours.match(url)
                if match:
                    repo, ref, path, anchor = match.groups()
                    if repo in repos and ref in ('main', 'HEAD', args.tag):
                        target = os.path.join(repos[repo], urllib.parse.unquote(path))
                        problem = check_target(target, anchor)
                        if problem:
                            problems.append((problem, where, url))
                        continue
                    unchecked.add(f'{repo}@{ref}')
                if re.match(r'https?://', url):
                    external.setdefault(url, where)
                    continue
                if url.startswith('mailto:'):
                    continue
                if name in args.absolute:
                    problems.append(('RELATIVE LINK', where, url))
                    continue
                path, _, anchor = url.partition('#')
                base = root if path.startswith('/') else os.path.dirname(os.path.abspath(name))
                target = os.path.abspath(name)
                if path:
                    target = os.path.normpath(os.path.join(base, urllib.parse.unquote(path.lstrip('/'))))
                problem = check_target(target, anchor)
                if problem:
                    problems.append((problem, where, url))

    if args.external:
        for url, where in sorted(external.items()):
            code = status(url)
            if code != 200:
                problems.append((f'HTTP {code}', where, url))

    for problem in problems:
        print(*problem, sep=' | ')
    for name in files:
        if os.path.getsize(name) >= RENDER_LIMIT:
            print(f'note: {name} is shown as raw text on GitHub ({os.path.getsize(name)} bytes)')
    if unchecked:
        print('note: not resolved against a checkout:', ', '.join(sorted(unchecked)))
    print(f'{len(files)} files, {len(problems)} problems, {len(external)} external URLs'
          + ('' if args.external else ' (not requested)'))
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main())
