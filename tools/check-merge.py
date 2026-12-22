#!/usr/bin/env python3
"""Did the merge keep every selector the change introduced?

Three merges in one night lost work that no test noticed: rules arrived on a branch, the merge resolved
the conflict by taking one side, and the other side's selectors were simply absent from the merged tree.
Nothing failed. The page still rendered, the gates still passed, and the loss only showed up when someone
looked at a picture of the face that had lost its rule. A count of changed lines does not catch it either,
because the merge is "clean" by git's reckoning.

So this compares sets of selectors, not lines. For a merge commit M with parents P1 and P2 and merge base
B: everything P1 or P2 introduced over B must still be present in M. A selector that a branch introduced
and the merge does not carry is named, and the check fails.

The comparison is deliberately one-way. A merge that drops an OLD selector on purpose - the second-name
removal is exactly that - is not a loss, so selectors that predate the branch are not required to survive.
What is required is that the branch's own new rules arrive intact. A selector that really should go is
listed in --allow with its reason, and the run prints it as allowed rather than failing silently.

Usage:
  python3 tools/check-merge.py                      # HEAD, if HEAD is a merge
  python3 tools/check-merge.py --merge 353cf34
  python3 tools/check-merge.py --base 43101c2 --head 353cf34   # a range, no merge required
  python3 tools/check-merge.py --allow tools/merge-allow.txt

--allow file format: one entry per line, `selector<TAB>why it is allowed to be gone`. Blank lines and
lines starting with # are ignored.

Exit 0 when every introduced selector is present (or allowed), 1 when any is missing.
"""
import argparse, os, re, subprocess, sys

FILES = ('index.html',)
FILE_GLOBS = ('assets/',)
EXTS = ('.css',)


def git(repo, *args):
    p = subprocess.run(('git',) + args, cwd=repo, capture_output=True, text=True)
    if p.returncode != 0:
        raise SystemExit('git %s failed: %s' % (' '.join(args), p.stderr.strip()))
    return p.stdout


def tree_files(repo, rev):
    """The style files this rev carries: index.html plus every .css under assets/."""
    out = git(repo, 'ls-tree', '-r', '--name-only', rev).splitlines()
    keep = []
    for path in out:
        if path in FILES or (path.startswith(FILE_GLOBS) and path.endswith(EXTS)):
            keep.append(path)
    return keep


def blob(repo, rev, path):
    p = subprocess.run(('git', 'show', '%s:%s' % (rev, path)), cwd=repo, capture_output=True, text=True)
    return p.stdout if p.returncode == 0 else ''


def selectors(text):
    """Every selector in a stylesheet, normalised, with at-rule conditions and declarations excluded.

    A brace-depth stack is what keeps declarations from being read as selectors: inside a rule body the
    text before a `;` is a declaration, and inside an at-rule the text before a `{` is still a selector.
    """
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    out, buf, stack = set(), [], []
    for ch in text:
        if ch == '{':
            head = ''.join(buf).strip()
            buf = []
            if head.startswith('@'):
                # a keyframes block holds from/to/percent steps, which are not selectors anywhere else
                stack.append('kf' if 'keyframes' in head else 'at')
                continue
            if 'rule' not in stack and 'kf' not in stack:
                for part in head.split(','):
                    sel = ' '.join(part.split())
                    # a bare quoted string is a JS value read through an inline style block, not a selector
                    # a selector never carries a semicolon; a chunk of inline JS does
                    if (not sel or sel.startswith('@') or ';' in sel
                            or re.fullmatch(r'["\'][^"\']*["\']', sel)):
                        continue
                    out.add(sel)
            stack.append('rule')
        elif ch == '}':
            if stack:
                stack.pop()
            buf = []
        elif ch == ';':
            if 'rule' in stack:
                buf = []
            else:
                buf.append(ch)
        else:
            buf.append(ch)
    return out


def style_selectors(repo, rev):
    s = set()
    for path in tree_files(repo, rev):
        s |= selectors(blob(repo, rev, path))
    return s


def load_allow(path):
    allow = {}
    if not path:
        return allow
    with open(path, encoding='utf-8') as fh:
        for line in fh:
            line = line.rstrip('\n')
            if not line.strip() or line.lstrip().startswith('#'):
                continue
            sel, _, why = line.partition('\t')
            allow[' '.join(sel.split())] = why.strip() or 'no reason given'
    return allow


def report(side, base, introduced, merged, allow):
    missing = sorted(introduced - merged)
    allowed = [m for m in missing if m in allow]
    lost = [m for m in missing if m not in allow]
    print('%s: %d selectors introduced over %s, %d present in the merged tree, %d allowed gone, %d MISSING'
          % (side, len(introduced), base[:12], len(introduced & merged), len(allowed), len(lost)))
    for m in allowed:
        print('  allowed: %s  (%s)' % (m, allow[m]))
    for m in lost:
        print('  MISSING: %s' % m)
    return lost


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--repo', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    ap.add_argument('--merge', default=None, help='merge commit to check (default HEAD when it is a merge)')
    ap.add_argument('--base', default=None, help='range mode: the commit the change started from')
    ap.add_argument('--head', default=None, help='range mode: the commit the change ended at')
    ap.add_argument('--allow', default=None, help='file of selectors allowed to be gone, with reasons')
    a = ap.parse_args()
    repo, allow = a.repo, load_allow(a.allow)

    if a.base or a.head:
        if not (a.base and a.head):
            raise SystemExit('range mode needs both --base and --head')
        base, head = a.base, a.head
        merged = style_selectors(repo, head)
        introduced = style_selectors(repo, head) - style_selectors(repo, base)
        lost = report('range %s..%s' % (base[:12], head[:12]), base, introduced, merged, allow)
    else:
        merge = a.merge or 'HEAD'
        parents = git(repo, 'rev-list', '--parents', '-n', '1', merge).split()[1:]
        if len(parents) < 2:
            raise SystemExit('%s is not a merge (%d parent%s); use --base/--head for a range'
                             % (merge, len(parents), '' if len(parents) == 1 else 's'))
        base = git(repo, 'merge-base', *parents).strip()
        merged = style_selectors(repo, merge)
        print('merge %s of %s and %s, base %s, %d selectors in the merged tree'
              % (merge[:12], parents[0][:12], parents[1][:12], base[:12], len(merged)))
        lost = []
        for p in parents:
            introduced = style_selectors(repo, p) - style_selectors(repo, base)
            lost += report('parent %s' % p[:12], base, introduced, merged, allow)

    if lost:
        print('FAIL: %d selector(s) the change introduced are not in the merged tree' % len(lost))
        return 1
    print('PASS: every selector the change introduced is in the merged tree')
    return 0


if __name__ == '__main__':
    sys.exit(main())
