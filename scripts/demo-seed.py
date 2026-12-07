#!/usr/bin/env python3
"""Fill a throwaway Scraptron with the demo company the docs' screenshots and videos show.

    scripts/throwaway-server.sh start docs 4797
    python3 -I scripts/demo-seed.py docs 4797

Everything is made through the API, as the test owner of that throwaway server, and is made up:
a "Tip calculator" git project and a "Docs site" folder project, a "Web team" (Bo, Fay, Dee) with
Rae as the reviewer, tasks in each column, a second person (Sam, an editor), and a second machine
("Studio Mac mini", a second `scraptron worker` on this computer) shared with Sam with limits.

It writes the ids it made to <data folder>/seed.json, which `scripts/docs-media/shots.mjs` uses to
fill `{tip}`-style placeholders in the shot list. It never touches a real Scraptron: it only talks
to the throwaway server named on the command line and reads its cookie from its data folder.
"""
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

if len(sys.argv) != 3:
    sys.exit(__doc__)
NAME, PORT = sys.argv[1], int(sys.argv[2])
DIR = os.path.join(os.environ.get('SCRAPTRON_TEST_DIR', '/tmp/scraptron-test'), NAME)
BASE = f'http://127.0.0.1:{PORT}'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
cookie = open(os.path.join(DIR, 'cookie')).read().strip()


def call(method, path, body=None, cookie_value=None, ok=(200, 201, 204)):
    req = urllib.request.Request(
        f'{BASE}/api{path}', method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={'cookie': f'scraptron_session={cookie_value or cookie}', 'content-type': 'application/json', 'origin': BASE})
    try:
        r = urllib.request.urlopen(req, timeout=60)
        text = r.read()
        return json.loads(text) if text else None
    except urllib.error.HTTPError as e:
        if e.code in ok:
            return None
        sys.exit(f'{method} {path} answered {e.code}: {e.read().decode()[:400]}')


def git(cwd, *args):
    subprocess.run(['git', *args], cwd=cwd, check=True, capture_output=True,
                   env={**os.environ, 'GIT_AUTHOR_NAME': 'Demo', 'GIT_AUTHOR_EMAIL': 'demo@example.com',
                        'GIT_COMMITTER_NAME': 'Demo', 'GIT_COMMITTER_EMAIL': 'demo@example.com'})


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as f:
        f.write(text)


# --- Repositories on disk -------------------------------------------------------------------
tip = os.path.join(DIR, 'repos', 'tip-calculator')
if not os.path.isdir(os.path.join(tip, '.git')):
    write(os.path.join(tip, 'README.md'), '# Tip calculator\n\nA small web page that splits a bill and adds a tip.\n')
    write(os.path.join(tip, 'index.html'), '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Tip calculator</title></head>\n<body>\n  <h1>Tip calculator</h1>\n</body>\n</html>\n')
    git(tip, 'init', '-q', '-b', 'main')
    git(tip, 'add', '.')
    git(tip, 'commit', '-q', '-m', 'Start the tip calculator')
docs = os.path.join(DIR, 'repos', 'docs-site')
if not os.path.isdir(docs):
    write(os.path.join(docs, 'index.md'), '# Docs\n\nHow to use the tip calculator.\n')

# --- People ---------------------------------------------------------------------------------
me = call('GET', '/auth/status')
people = {u['email']: u for u in call('GET', '/users')}
if 'sam@example.com' not in people:
    inv = call('POST', '/users/invites', {'email': 'sam@example.com'})
    token = inv['path'].rstrip('/').split('/')[-1]
    # Accepting signs Sam in; the throwaway password is a test value for this server only.
    req = urllib.request.Request(f'{BASE}/api/invites/{token}/accept', method='POST',
                                 data=json.dumps({'name': 'Sam Rivera', 'password': 'a long password'}).encode(),
                                 headers={'content-type': 'application/json', 'origin': BASE})
    urllib.request.urlopen(req, timeout=30).read()
    people = {u['email']: u for u in call('GET', '/users')}
sam = people['sam@example.com']

# --- Team and agents ------------------------------------------------------------------------
teams = {t['name']: t for t in call('GET', '/teams')}
team = teams.get('Web team') or call('POST', '/teams', {
    'name': 'Web team', 'description': 'Builds and ships the tip calculator.', 'color': '#7c5cff'})

AGENTS = [
    ('bo', 'Bo', 'Backend developer', 'Writes the server side: small APIs, tests and data.', '#22c55e'),
    ('fay', 'Fay', 'Frontend developer', 'Builds pages and components that work on a phone.', '#3b82f6'),
    ('dee', 'Dee', 'Designer', 'Designs screens, colours and copy, and checks them in the browser.', '#ec4899'),
    ('rae', 'Rae', 'Reviewer', 'Reviews finished work against the task and its acceptance criteria.', '#f59e0b'),
]
agents = {a['name']: a for a in call('GET', '/agents')}
for name, display, role, description, color in AGENTS:
    if name not in agents:
        agents[name] = call('POST', '/agents', {
            'name': name, 'display_name': display, 'role': role, 'description': description, 'color': color,
            'provider': 'claude', 'permission_mode': 'acceptEdits', 'git_access': name != 'rae',
            'team_ids': [team['id']] if name != 'rae' else []})

# --- Projects -------------------------------------------------------------------------------
projects = {p['name']: p for p in call('GET', '/projects')}
tipp = projects.get('Tip calculator') or call('POST', '/projects', {
    'name': 'Tip calculator', 'description': 'A small web page that splits a bill and adds a tip.',
    'repo_url': tip, 'default_branch': 'main', 'template': 'software'})
call('PUT', f'/projects/{tipp["id"]}/teams/{team["id"]}')
call('PATCH', f'/projects/{tipp["id"]}', {'reviewer_id': agents['rae']['id'], 'wip_limits': {'running': 3}})
this_mac = next(w for w in call('GET', '/workers') if w['name'] != 'Studio Mac mini')
if this_mac['name'] != 'MacBook Air':  # not this computer's own name in pictures
    call('PATCH', f'/workers/{this_mac["id"]}', {'name': 'MacBook Air'})
docsp = projects.get('Docs site') or call('POST', '/projects', {
    'name': 'Docs site', 'description': 'How-to pages for the tip calculator.',
    'workspace_kind': 'folder', 'folder': docs, 'preferred_worker_id': this_mac['id'], 'template': 'writing'})
call('PATCH', f'/projects/{tipp["id"]}/members/{sam["id"]}', {'role': 'editor'}, ok=(200, 201, 204, 404))

# --- A second machine -----------------------------------------------------------------------
workers = {w['name']: w for w in call('GET', '/workers')}
studio = workers.get('Studio Mac mini')
if not studio:
    made = call('POST', '/workers', {'name': 'Studio Mac mini', 'max_sessions': 2})
    studio = made['worker']
    home = os.path.join(DIR, 'studio')
    os.makedirs(home, exist_ok=True)
    log = open(os.path.join(home, 'worker.log'), 'a')
    # The token goes through the environment, never the command line.
    proc = subprocess.Popen([os.path.join(ROOT, 'target', 'debug', 'scraptron'), 'worker', '--server', BASE,
                             '--workspaces', os.path.join(home, 'workspaces')],
                            env={**os.environ, 'SCRAPTRON_WORKER_TOKEN': made['token'], 'SCRAPTRON_HOME': home},
                            stdout=log, stderr=log, start_new_session=True)
    write(os.path.join(home, 'pid'), str(proc.pid))
shares = call('GET', f'/workers/{studio["id"]}/shares')
if not shares['shares']:
    made = call('POST', f'/workers/{studio["id"]}/shares', {
        'email': sam['email'], 'access': 'run', 'providers': ['claude'], 'max_permission_mode': 'acceptEdits',
        'project_ids': [tipp['id']], 'max_sessions': 1, 'allow_git': False, 'allow_mcp': False,
        'cap_turns': 200, 'cap_hours': 20})
    # Sam accepts the link, signed in as Sam (a test account of this throwaway server).
    req = urllib.request.Request(f'{BASE}/api/auth/login', method='POST',
                                 data=json.dumps({'email': sam['email'], 'password': 'a long password'}).encode(),
                                 headers={'content-type': 'application/json', 'origin': BASE})
    r = urllib.request.urlopen(req, timeout=30)
    sam_cookie = r.headers['set-cookie'].split('scraptron_session=')[1].split(';')[0]
    call('POST', f'/invites/{made["path"].rstrip("/").split("/")[-1]}/accept', {}, cookie_value=sam_cookie)

# --- Tasks in every column ------------------------------------------------------------------
TASKS = [
    ('Split the bill between several people', 'backlog', 'normal', None),
    ('Remember the last tip percentage', 'backlog', 'low', None),
    ('Dark theme for the page', 'approved', 'low', 'dee'),
    ('Round the total up to a whole amount', 'approved', 'normal', 'bo'),
    ('Show the tip for 10, 15 and 20 percent', 'review', 'high', 'fay'),
    ('Set up the page and its styles', 'done', 'high', 'fay'),
]
existing = {t['title'] for t in call('GET', f'/tasks?project_id={tipp["id"]}')}
for title, status, priority, who in TASKS:
    if title in existing:
        continue
    call('POST', '/tasks', {'project_id': tipp['id'], 'title': title, 'status': status, 'priority': priority,
                            'assignee_id': agents[who]['id'] if who else None,
                            'description': f'{title}. Keep it small and covered by a test.'})

# --- Notes ----------------------------------------------------------------------------------
if not call('GET', f'/memory?project_id={tipp["id"]}'):
    call('POST', '/memory', {'project_id': tipp['id'], 'scope': 'team',
                             'text': 'Money is shown with two decimals and the currency sign of the browser\'s locale.'},
         ok=(200, 201, 204, 400, 422))

seed = {'owner': me.get('user', me), 'tip': tipp['id'], 'docs': docsp['id'], 'team': team['id'],
        'studio': studio['id'], 'sam': sam['id'], **{n: a['id'] for n, a in agents.items()}}
write(os.path.join(DIR, 'seed.json'), json.dumps(seed, indent=2))
for _ in range(20):
    if any(w['id'] == studio['id'] and w.get('online') for w in call('GET', '/workers')):
        break
    time.sleep(0.5)
print('seeded', NAME, json.dumps({k: v for k, v in seed.items() if k != 'owner'}))
