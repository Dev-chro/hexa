"""Refresh charts while retaining existing local artwork."""
import argparse
from collections import Counter
from datetime import datetime, timezone
from html import unescape
import json
from pathlib import Path
import re
from urllib.parse import urljoin
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1] / 'assets/kawaii-sushi-hexa'
URL = 'https://kawaii-sushi.com/maplestory/job/hexa-skill-order/'


def fetch(url):
    with urlopen(url, timeout=30) as response:
        return response.read()


def key(step):
    return [step['sourceIcon'], step['statSlot'] or '', step['targetLevel']]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--job', help='Update or add only this job ID')
    args = parser.parse_args()
    manifest_path = ROOT / 'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8-sig'))
    page = fetch(URL).decode()
    sections = dict(re.findall(r'<section class="hxg" id="([^"]+)"[^>]*>(.*?)</section>', page, re.S))
    assert {job['id'] for job in manifest['jobs']} <= set(sections)
    if args.job and args.job not in sections:
        raise ValueError('Job not found: ' + args.job)
    legacy = manifest.get('legacyProgress')
    if legacy is None:
        legacy = {j['id']: {b: {s['order']: key(s) for s in steps} for b, steps in j['bases'].items()} for j in manifest['jobs']}
    downloads = {}
    changes = []
    known = {job['id'] for job in manifest['jobs']}
    for job_id, section in sections.items():
        if job_id in known or (args.job and args.job != job_id):
            continue
        name = unescape(re.search(r'<h3 class="hxg__title"[^>]*>\s*([^<]+)', section)[1]).strip()
        source = re.search(r'<img class="hxg__chara"[^>]*src="([^"]+)"', section)[1]
        character = './character_' + source.rsplit('/', 1)[-1]
        manifest['jobs'].append(dict(id=job_id, name=name, character=character,
                                    source=URL + '#' + job_id, bases={}))
        downloads[ROOT / job_id / character] = source
    for job in manifest['jobs']:
        if args.job and job['id'] != args.job:
            continue
        icons = {s['sourceIcon']: s['icon'] for steps in job['bases'].values() for s in steps}
        bases = {}
        for basis, pane in re.findall(r'data-pane="([^"]+)"[^>]*>.*?<ol class="hxg__flow"[^>]*>(.*?)</ol>', sections[job['id']], re.S):
            rows = []
            for tag, body in re.findall(r'(<li\b[^>]*>)(.*?)</li>', pane, re.S):
                order, level = re.search(r'title="(\d+)\.[^"]*?Lv(\d+)"', tag).groups()
                source, name = map(unescape, re.search(r'data-ic="([^"]+)" data-nm="([^"]*)"', body).groups())
                slot = re.search(r'hxg__statroman[^>]*>\s*([^<]+)', body)
                if source not in icons:
                    icons[source] = './new_' + source.rsplit('/', 1)[-1]
                    destination = ROOT / job['id'] / icons[source]
                    assert not destination.exists() and destination not in downloads
                    downloads[destination] = source
                rows.append(dict(order=int(order), skill=name, targetLevel=int(level),
                                 statSlot=unescape(slot[1]).strip() if slot else None,
                                 icon=icons[source], sourceIcon=source))
            assert rows and [s['order'] for s in rows] == list(range(1, len(rows) + 1))
            bases[basis] = rows
        assert not job['bases'] or bases.keys() == job['bases'].keys()
        for basis, rows in bases.items():
            old = job['bases'].get(basis, [])
            if old != rows:
                removed = Counter(map(tuple, map(key, old))) - Counter(map(tuple, map(key, rows)))
                changes.append((job['id'], basis, len(old), len(rows), sum(removed.values())))
        job['bases'] = bases
    print('Changed charts (job, basis, old, new, removed keys):', changes)
    print('New icon paths:', sorted(set(downloads.values())))
    if args.apply:
        payloads = {source: fetch(urljoin(URL, source)) for source in set(downloads.values())}
        for target, source in downloads.items():
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(payloads[source])
        manifest.update(retrievedAt=datetime.now(timezone.utc).isoformat(), legacyProgress=legacy)
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
