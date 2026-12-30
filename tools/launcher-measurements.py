#!/usr/bin/env python3
"""Which sizes did the launcher gate actually measure - per size, from the run's own results file.

WHY THIS EXISTS. On 2026-12-30 the ORBIT ship ended could-not-measure and wrote no tag for bytes that were live
and verified, because one size (844x364) was unmeasured in the ship's first gate run and measured in its second.
Two separate faults produced that:

  * tools/ship.sh set UNMEASURED_LAUNCHER=1 when the gate exited 3 and nothing ever cleared it, so a later run
    that measured every size left the ship believing a measurement was still missing.
  * the workflow's annotation grepped the shared log for `NNNxNNN: unmeasured -` and took the FIRST match, so it
    quoted the first run's line as "the measurement that did not run" - a size the gate had measured.

A single flag cannot carry this. The question is per size, and it is about the LAST measurement, so the gate
writes one line per size per run (tools/check-launcher-scroll.py --results) and this reads it:

  measured then measured    -> measured     (a re-measurement keeps the size measured)
  unmeasured then measured  -> measured     (the later measurement wins)
  measured then unmeasured  -> unmeasured   (so does a later failure)
  never mentioned           -> unknown      (a run that recorded nothing is not a run that measured everything)

Exit codes: 0 every size was measured, 3 at least one was not, or the file says nothing.

--self-test carries a case whose answer is wrong under "first match wins", which is the fault this replaces.
"""
import argparse
import sys


def last_per_size(lines):
    """{size: (verdict, detail)} - the LAST line for each size wins, because a later measurement is the answer."""
    out = {}
    for raw in lines:
        line = raw.rstrip('\n')
        if not line.strip():
            continue
        parts = line.split('\t')
        size = parts[0].strip()
        verdict = parts[1].strip() if len(parts) > 1 else ''
        detail = parts[2].strip() if len(parts) > 2 else ''
        if not size:
            continue
        out[size] = (verdict, detail)
    return out


def unmeasured(rows):
    """The sizes whose last measurement is not a measurement, in file order, as report lines."""
    return ['%s: unmeasured - %s' % (size, detail or 'no detail recorded')
            for size, (verdict, detail) in rows.items() if verdict != 'measured']


def decide(rows):
    """(report lines, exit code) for a parsed results file - one place where "nothing recorded" is decided.

    A file that recorded nothing is not a file that measured everything: the gate may have died before its first
    size, or never been given --results. Both answers are "unknown", and unknown is exit 3.
    """
    if rows is None or not rows:
        return [], 3
    missing = unmeasured(rows)
    return missing, (0 if not missing else 3)


def read(path):
    try:
        with open(path, encoding='utf-8') as handle:
            return last_per_size(handle)
    except FileNotFoundError:
        return None


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument('--results', default='', help='the file tools/check-launcher-scroll.py --results wrote')
    ap.add_argument('--flag', action='store_true', help='print 1 when any size is unmeasured, 0 when none is')
    ap.add_argument('--self-test', action='store_true')
    a = ap.parse_args(argv[1:])

    if a.self_test:
        return self_test()
    if not a.results:
        print('usage: launcher-measurements.py --results FILE [--flag] | --self-test', file=sys.stderr)
        return 2

    rows = read(a.results)
    if rows is None or not rows:
        why = (('the gate wrote no per-size results file (%s), so which sizes it measured is unknown' % a.results)
               if rows is None else
               ('the per-size results file (%s) holds no measurement, so which sizes were measured is unknown'
                % a.results))
        # In --flag mode the caller wants a number and must not be handed prose: a missing file is not "nothing
        # is unmeasured", it is "nobody knows", and the caller's fallback turns that into could-not-measure.
        if not a.flag:
            print(why)
        print(why, file=sys.stderr)
        return 3

    missing, rc = decide(rows)
    if a.flag:
        print('1' if missing else '0')
        return 0
    for line in missing:
        print(line)
    return rc


CASES = [
    ('every size measured clears the flag',
     ['1280x691\tmeasured\tok', '684x412\tmeasured\tok', '844x364\tmeasured\tok'],
     0, 0),
    ('one unmeasured size is named',
     ['1280x691\tmeasured\tok', '844x364\tunmeasured\tthe grid was not on the page after 20.1s'],
     1, 3),
    ('a size measured after it was unmeasured is measured - the first match would say otherwise',
     ['844x364\tunmeasured\tthe grid was not on the page after 20.1s', '844x364\tmeasured\tok'],
     0, 0),
    ('a size unmeasured after it was measured is unmeasured',
     ['844x364\tmeasured\tok', '844x364\tunmeasured\tthe grid was not on the page after 20.1s'],
     1, 3),
    ('a run that measured three of five leaves the other two unmeasured',
     ['1280x691\tmeasured\tok', '684x412\tmeasured\tok', '1440x900\tmeasured\tok',
      '844x364\tunmeasured\tthe grid was not on the page after 20.1s', '360x740\tunmeasured\tno grid'],
     2, 3),
    ('a file with no measurement says so instead of answering',
     [],
     0, 3),
]


def self_test():
    bad = 0
    for name, lines, want_lines, want_rc in CASES:
        got, rc = decide(last_per_size(lines))
        ok = len(got) == want_lines and rc == want_rc
        print('%s %-78s expected %d line(s)/rc %d, got %d/rc %d'
              % ('ok  ' if ok else 'FAIL', name, want_lines, want_rc, len(got), rc))
        if not ok:
            bad += 1
            for line in got:
                print('       ' + line)
    print('self-test: %d/%d' % (len(CASES) - bad, len(CASES)))
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
